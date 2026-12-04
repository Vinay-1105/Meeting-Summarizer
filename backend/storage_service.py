import logging
import os
import re
from pathlib import Path, PurePosixPath
from urllib.parse import quote

import httpx

logger = logging.getLogger(__name__)

ALLOWED_STORAGE_BACKENDS = {'local', 'supabase'}
DEFAULT_STORAGE_BUCKET = 'meeting-audio'
DEFAULT_SIGNED_URL_TTL = 3600
DEFAULT_STORAGE_TIMEOUT_SECONDS = 30.0


class StorageError(RuntimeError):
    """Normalized storage failure carrying an HTTP status code without leaking credentials."""

    def __init__(self, message: str, status_code: int = 500):
        super().__init__(message)
        self.status_code = status_code


def get_configured_storage_backend(explicit_backend: str | None = None) -> str:
    """Resolve and validate the active storage backend ('local' by default, or 'supabase')."""
    raw = explicit_backend if explicit_backend is not None else os.getenv('STORAGE_BACKEND', 'local')
    normalized = str(raw or 'local').strip().lower()
    if normalized not in ALLOWED_STORAGE_BACKENDS:
        raise RuntimeError(
            f"Unsupported STORAGE_BACKEND '{normalized}'. Allowed values: local, supabase."
        )
    return normalized


def validate_object_key(raw_key: str | None) -> str:
    """
    Validate and normalize a relative POSIX storage object key (e.g. 'meetings/<uuid>_file.mp3').
    Rejects empty strings, traversal ('..'), leading slashes, URLs, backslashes, and control chars.
    """
    if not raw_key or not isinstance(raw_key, str):
        raise ValueError('Missing audio storage object key.')

    if any(ord(ch) < 32 or ord(ch) == 127 for ch in raw_key):
        raise ValueError('Audio storage object key contains invalid control characters.')

    cleaned = raw_key.strip().replace('\\', '/')
    if not cleaned or cleaned.startswith('/') or '://' in cleaned:
        raise ValueError('Audio storage object key must be a relative path.')

    if re.match(r'^[A-Za-z]:', cleaned):
        raise ValueError('Audio storage object key cannot include a Windows drive letter.')

    parts = [part for part in cleaned.split('/') if part != '']
    if not parts or any(part in {'.', '..'} for part in parts):
        raise ValueError('Audio storage object key escapes storage bucket.')

    normalized = str(PurePosixPath(*parts))
    if not normalized or normalized.startswith('.'):
        raise ValueError('Invalid audio storage object key.')
    return normalized


def resolve_local_upload_path(stored_path: str | None, upload_folder: Path) -> Path:
    """
    Resolve a local stored file path and verify it is strictly contained within upload_folder.
    Raises ValueError if the path is empty, invalid, or escapes upload_folder.
    """
    if not stored_path or not isinstance(stored_path, str):
        raise ValueError('Missing file path')

    upload_root = upload_folder.resolve()
    candidate = Path(stored_path).resolve()

    if candidate == upload_root or not candidate.is_relative_to(upload_root):
        raise ValueError('File path escapes upload directory')

    return candidate


def is_audio_reference_available(stored_ref: str | None, backend_name: str | None = None) -> bool:
    """
    Storage-aware existence check for list/detail serialization without triggering N+1 remote calls:
    - local backend: checks Path(stored_ref).is_file()
    - supabase backend: validates non-empty safe relative object key
    """
    if not stored_ref or not isinstance(stored_ref, str):
        return False

    try:
        mode = get_configured_storage_backend(backend_name)
    except RuntimeError:
        return False

    if mode == 'supabase':
        try:
            validate_object_key(stored_ref)
            return True
        except ValueError:
            return False

    try:
        return Path(stored_ref).is_file()
    except OSError:
        return False


class LocalAudioStorage:
    """Local filesystem storage backend anchored strictly under upload_folder."""

    mode = 'local'

    def __init__(self, upload_folder: str | Path):
        self.upload_root = Path(upload_folder).resolve()
        self.upload_root.mkdir(parents=True, exist_ok=True)

    def upload_bytes(self, object_key: str, data: bytes, content_type: str = 'application/octet-stream') -> str:
        safe_key = validate_object_key(object_key)
        # Keep existing flat UPLOAD_FOLDER/<uuid>_<stem>.<ext> layout for backward compatibility
        target_name = Path(safe_key).name
        saved_path = (self.upload_root / target_name).resolve()
        if saved_path == self.upload_root or not saved_path.is_relative_to(self.upload_root):
            raise StorageError('Invalid upload destination.', status_code=400)

        try:
            saved_path.write_bytes(data)
        except OSError as exc:
            logger.error('Failed to write uploaded audio file to local storage')
            raise StorageError('Failed to save uploaded audio file.', status_code=500) from exc

        return str(saved_path)

    def read_bytes(self, stored_ref: str | None) -> tuple[str, bytes]:
        try:
            resolved_path = resolve_local_upload_path(stored_ref, self.upload_root)
        except ValueError as exc:
            raise StorageError('Invalid audio file path for this meeting.', status_code=400) from exc

        if not resolved_path.is_file():
            raise StorageError('Audio file for this meeting was not found on server.', status_code=404)

        try:
            return resolved_path.name, resolved_path.read_bytes()
        except OSError as exc:
            logger.error('Failed reading local audio file for meeting playback/transcription')
            raise StorageError('Failed to read audio file from server.', status_code=500) from exc

    def exists(self, stored_ref: str | None) -> bool:
        try:
            resolved_path = resolve_local_upload_path(stored_ref, self.upload_root)
        except ValueError:
            return False
        return resolved_path.is_file()

    def get_audio_stream_target(self, stored_ref: str | None) -> dict:
        try:
            resolved_path = resolve_local_upload_path(stored_ref, self.upload_root)
        except ValueError as exc:
            raise StorageError('Invalid audio file path for this meeting.', status_code=400) from exc

        if not resolved_path.is_file():
            raise StorageError('Audio file for this meeting was not found on server.', status_code=404)

        return {
            'mode': 'file',
            'path': resolved_path,
            'size': resolved_path.stat().st_size,
        }

    def delete(self, stored_ref: str | None) -> bool:
        if not stored_ref:
            return False
        try:
            candidate = resolve_local_upload_path(stored_ref, self.upload_root)
        except ValueError:
            logger.warning('Skipping local file removal for out-of-bounds storage path')
            return False

        if not candidate.is_file():
            return False

        try:
            candidate.unlink()
            return True
        except OSError:
            logger.warning('Failed to remove local audio file during cleanup')
            return False


class SupabaseAudioStorage:
    """Private Supabase Storage REST adapter backed by HTTPX with service-role auth."""

    mode = 'supabase'

    def __init__(
        self,
        supabase_url: str,
        service_role_key: str,
        bucket: str = DEFAULT_STORAGE_BUCKET,
        signed_url_ttl: int = DEFAULT_SIGNED_URL_TTL,
        timeout_seconds: float = DEFAULT_STORAGE_TIMEOUT_SECONDS,
        http_client=None,
    ):
        base_url = (supabase_url or '').strip().rstrip('/')
        if not base_url or not (base_url.startswith('https://') or base_url.startswith('http://')):
            raise RuntimeError('SUPABASE_URL must be a valid http(s) URL when STORAGE_BACKEND=supabase.')

        key = (service_role_key or '').strip()
        if not key or key.startswith('your_'):
            raise RuntimeError('SUPABASE_SERVICE_ROLE_KEY must be configured when STORAGE_BACKEND=supabase.')

        bucket_name = (bucket or DEFAULT_STORAGE_BUCKET).strip()
        if not bucket_name or '/' in bucket_name or '..' in bucket_name:
            raise RuntimeError('SUPABASE_STORAGE_BUCKET must be a valid bucket name.')

        self.supabase_url = base_url
        self._service_role_key = key
        self.bucket = bucket_name
        self.signed_url_ttl = max(60, int(signed_url_ttl or DEFAULT_SIGNED_URL_TTL))
        self.timeout_seconds = float(timeout_seconds or DEFAULT_STORAGE_TIMEOUT_SECONDS)
        self._http_client = http_client or httpx

    def _auth_headers(self, extra: dict | None = None) -> dict[str, str]:
        headers = {
            'Authorization': f'Bearer {self._service_role_key}',
            'apikey': self._service_role_key,
        }
        if extra:
            headers.update(extra)
        return headers

    @staticmethod
    def _encode_key(object_key: str) -> str:
        safe_key = validate_object_key(object_key)
        return quote(safe_key, safe='/')

    @staticmethod
    def _is_not_found_response(response) -> bool:
        if response.status_code == 404:
            return True
        if response.status_code == 400:
            try:
                body = response.json()
            except Exception:
                body = {}
            if isinstance(body, dict):
                status_val = str(body.get('statusCode') or '').strip()
                err_val = str(body.get('error') or body.get('message') or '').lower()
                if status_val == '404' or 'not_found' in err_val or 'not found' in err_val:
                    return True
        return False

    def _request(self, method: str, url: str, **kwargs):
        kwargs.setdefault('timeout', self.timeout_seconds)
        try:
            return self._http_client.request(method, url, **kwargs)
        except httpx.TimeoutException as exc:
            logger.warning('Supabase storage request timed out (%s)', method)
            raise StorageError('Audio storage service timed out. Please retry.', status_code=504) from exc
        except httpx.HTTPError as exc:
            logger.error('Supabase storage network error (%s): %s', method, type(exc).__name__)
            raise StorageError('Unable to reach audio storage service.', status_code=502) from exc

    def upload_bytes(self, object_key: str, data: bytes, content_type: str = 'application/octet-stream') -> str:
        safe_key = validate_object_key(object_key)
        encoded_key = quote(safe_key, safe='/')
        url = f'{self.supabase_url}/storage/v1/object/{self.bucket}/{encoded_key}'
        headers = self._auth_headers({
            'Content-Type': content_type or 'application/octet-stream',
            'x-upsert': 'false',
        })
        response = self._request('POST', url, headers=headers, content=data)
        if response.status_code not in (200, 201):
            logger.error('Supabase storage upload failed (status=%s)', response.status_code)
            raise StorageError('Failed to upload audio file to cloud storage.', status_code=502)
        return safe_key

    def exists(self, stored_ref: str | None) -> bool:
        try:
            encoded_key = self._encode_key(stored_ref)
        except ValueError:
            return False

        url = f'{self.supabase_url}/storage/v1/object/{self.bucket}/{encoded_key}'
        response = self._request('HEAD', url, headers=self._auth_headers())
        if response.status_code == 200:
            return True
        if self._is_not_found_response(response):
            return False

        if response.status_code == 400 and not getattr(response, 'content', b''):
            # HTTP HEAD strips response bodies; inspect metadata JSON only before classifying 400.
            info_url = f'{self.supabase_url}/storage/v1/object/info/authenticated/{self.bucket}/{encoded_key}'
            info_response = self._request('GET', info_url, headers=self._auth_headers())
            if info_response.status_code == 200:
                return True
            if self._is_not_found_response(info_response):
                return False
            logger.warning('Supabase storage existence check returned status=%s', info_response.status_code)
            raise StorageError('Failed to verify audio object in cloud storage.', status_code=502)

        logger.warning('Supabase storage existence check returned status=%s', response.status_code)
        raise StorageError('Failed to verify audio object in cloud storage.', status_code=502)

    def read_bytes(self, stored_ref: str | None) -> tuple[str, bytes]:
        try:
            safe_key = validate_object_key(stored_ref)
        except ValueError as exc:
            raise StorageError('Invalid audio storage key for this meeting.', status_code=400) from exc

        encoded_key = quote(safe_key, safe='/')
        url = f'{self.supabase_url}/storage/v1/object/{self.bucket}/{encoded_key}'
        response = self._request('GET', url, headers=self._auth_headers())
        if self._is_not_found_response(response):
            raise StorageError('Audio file for this meeting was not found in storage.', status_code=404)
        if response.status_code != 200:
            logger.error('Supabase storage download failed (status=%s)', response.status_code)
            raise StorageError('Failed to fetch audio file from cloud storage.', status_code=502)
        return Path(safe_key).name, response.content

    def create_signed_url(self, stored_ref: str | None) -> str:
        try:
            safe_key = validate_object_key(stored_ref)
        except ValueError as exc:
            raise StorageError('Invalid audio storage key for this meeting.', status_code=400) from exc

        if not self.exists(safe_key):
            raise StorageError('Audio file for this meeting was not found in storage.', status_code=404)

        encoded_key = quote(safe_key, safe='/')
        url = f'{self.supabase_url}/storage/v1/object/sign/{self.bucket}/{encoded_key}'
        headers = self._auth_headers({'Content-Type': 'application/json'})
        response = self._request('POST', url, headers=headers, json={'expiresIn': self.signed_url_ttl})

        if self._is_not_found_response(response):
            raise StorageError('Audio file for this meeting was not found in storage.', status_code=404)
        if response.status_code != 200:
            logger.error('Supabase signed URL generation failed (status=%s)', response.status_code)
            raise StorageError('Failed to generate audio playback URL.', status_code=502)

        try:
            payload = response.json()
        except ValueError as exc:
            raise StorageError('Invalid response received from audio storage service.', status_code=502) from exc

        raw_signed = payload.get('signedURL') or payload.get('signedUrl') if isinstance(payload, dict) else None
        if not raw_signed or not isinstance(raw_signed, str):
            raise StorageError('Audio storage service did not return a signed URL.', status_code=502)

        if raw_signed.startswith('http://') or raw_signed.startswith('https://'):
            return raw_signed
        if raw_signed.startswith('/storage/v1/'):
            return f'{self.supabase_url}{raw_signed}'
        if raw_signed.startswith('/'):
            return f'{self.supabase_url}/storage/v1{raw_signed}'
        return f'{self.supabase_url}/storage/v1/{raw_signed}'

    def get_audio_stream_target(self, stored_ref: str | None) -> dict:
        signed_url = self.create_signed_url(stored_ref)
        return {
            'mode': 'redirect',
            'signed_url': signed_url,
            'ttl': self.signed_url_ttl,
        }

    def delete(self, stored_ref: str | None) -> bool:
        if not stored_ref:
            return False
        try:
            safe_key = validate_object_key(stored_ref)
        except ValueError:
            logger.warning('Skipping Supabase deletion for invalid storage key')
            return False

        url = f'{self.supabase_url}/storage/v1/object/{self.bucket}'
        headers = self._auth_headers({'Content-Type': 'application/json'})
        try:
            response = self._request('DELETE', url, headers=headers, json={'prefixes': [safe_key]})
        except StorageError:
            logger.warning('Failed to delete audio object from Supabase storage')
            return False

        if response.status_code in (200, 204):
            return True
        if self._is_not_found_response(response):
            return False
        logger.warning('Supabase storage delete returned status=%s', response.status_code)
        return False


def build_audio_storage(config: dict, http_client=None):
    """Construct the configured storage backend from Flask config or environment variables."""
    mode = get_configured_storage_backend(config.get('STORAGE_BACKEND'))
    if mode == 'local':
        return LocalAudioStorage(config['UPLOAD_FOLDER'])

    raw_ttl = config.get('SUPABASE_SIGNED_URL_TTL') or os.getenv('SUPABASE_SIGNED_URL_TTL', str(DEFAULT_SIGNED_URL_TTL))
    try:
        ttl = int(str(raw_ttl).strip())
    except ValueError as exc:
        raise RuntimeError('SUPABASE_SIGNED_URL_TTL must be a positive integer.') from exc
    if ttl < 60:
        raise RuntimeError('SUPABASE_SIGNED_URL_TTL must be at least 60 seconds.')

    return SupabaseAudioStorage(
        supabase_url=config.get('SUPABASE_URL') or os.getenv('SUPABASE_URL', ''),
        service_role_key=config.get('SUPABASE_SERVICE_ROLE_KEY') or os.getenv('SUPABASE_SERVICE_ROLE_KEY', ''),
        bucket=config.get('SUPABASE_STORAGE_BUCKET') or os.getenv('SUPABASE_STORAGE_BUCKET', DEFAULT_STORAGE_BUCKET),
        signed_url_ttl=ttl,
        http_client=http_client,
    )
