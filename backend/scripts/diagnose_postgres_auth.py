"""
Read-only diagnostic tool for Supabase PostgreSQL authentication and connectivity.

Safety guarantees:
- Never modifies database tables, data, schemas, sequences, Storage, or .env files.
- Never prints passwords, tokens, API keys, or complete connection URLs.
- Reads passwords only from DATABASE_URL env (--from-env) or getpass prompt.
- Tests DNS resolution, TCP connectivity, direct psycopg 3 auth, and SQLAlchemy + psycopg 3 auth.
- Executes only: SELECT current_database(), current_user, version();
"""

from __future__ import annotations

import argparse
import getpass
import os
import socket
import sys
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote, urlsplit

import psycopg
from dotenv import dotenv_values
from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL

BACKEND_DIR = Path(__file__).resolve().parents[1]
SCRIPTS_DIR = Path(__file__).resolve().parent
for path_entry in (BACKEND_DIR, SCRIPTS_DIR):
    if str(path_entry) not in sys.path:
        sys.path.insert(0, str(path_entry))

import migrate_sqlite_to_supabase as mig  # noqa: E402

DEFAULT_PROJECT_REF = 'dlxsbefozdircvvsatlb'
DEFAULT_POOLER_HOST = 'aws-1-ap-southeast-1.pooler.supabase.com'
DEFAULT_PORT = 5432
DEFAULT_DBNAME = 'postgres'
READ_ONLY_QUERY = 'SELECT current_database(), current_user, version();'


def _scrub_secrets(message: str, secrets: tuple[str, ...]) -> str:
    """Remove any raw, URL-encoded, or URL-decoded secret values from text."""
    cleaned = message
    expanded: list[str] = []
    for item in secrets:
        if not item:
            continue
        expanded.append(item)
        expanded.append(quote(item, safe=''))
        expanded.append(unquote(item))
    for secret in sorted(set(expanded), key=len, reverse=True):
        if secret:
            cleaned = cleaned.replace(secret, '***')
    if '://' in cleaned and '@' in cleaned:
        tokens = [
            mig.redact_database_url(tok) if ('://' in tok and '@' in tok) else tok
            for tok in cleaned.split()
        ]
        cleaned = ' '.join(tokens)
    return cleaned


def inspect_environment_sources() -> dict[str, Any]:
    """Inspect process env and .env files strictly without reading/exposing secrets."""
    proc_db = os.environ.get('DATABASE_URL', '').strip()
    proc_info = mig.redact_database_url(proc_db) if proc_db else '<unset>'

    dotenv_info: dict[str, str] = {}
    for rel_path in ('.env', 'backend/.env'):
        full_path = BACKEND_DIR.parent / rel_path
        if full_path.is_file():
            vals = dotenv_values(full_path)
            raw_val = (vals.get('DATABASE_URL') or '').strip()
            dotenv_info[rel_path] = mig.redact_database_url(raw_val) if raw_val else '<unset>'
        else:
            dotenv_info[rel_path] = '<missing>'

    return {
        'process_DATABASE_URL': proc_info,
        'dotenv_DATABASE_URL': dotenv_info,
        'DB_SSLMODE': (os.getenv('DB_SSLMODE') or 'require').strip() or 'require',
    }


def check_dns_and_tcp(host: str, port: int, timeout_seconds: float = 5.0) -> tuple[bool, list[str], str]:
    """Test DNS resolution and TCP socket reachability for host:port."""
    try:
        addr_infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        return False, [], f'DNS_FAILED: {exc}'

    resolved_ips = sorted({f'{info[4][0]} ({info[0].name})' for info in addr_infos})
    tcp_errors: list[str] = []
    for family, _, _, _, sockaddr in addr_infos:
        sock = socket.socket(family, socket.SOCK_STREAM)
        sock.settimeout(timeout_seconds)
        try:
            sock.connect(sockaddr)
            return True, resolved_ips, f'TCP_OK ({sockaddr[0]}:{port})'
        except OSError as exc:
            tcp_errors.append(f'{sockaddr[0]}: {exc}')
        finally:
            sock.close()

    return False, resolved_ips, f'TCP_FAILED ({"; ".join(tcp_errors)})'


def test_direct_psycopg(
    *,
    host: str,
    port: int,
    dbname: str,
    user: str,
    password: str,
    sslmode: str = 'require',
) -> tuple[bool, str]:
    """Test direct psycopg 3 connection using keyword parameters (zero URL parsing)."""
    connect_kwargs: dict[str, Any] = {
        'host': host,
        'port': port,
        'dbname': dbname,
        'user': user,
        'password': password,
        'sslmode': sslmode,
        'connect_timeout': 10,
    }
    if port == 6543:
        connect_kwargs['prepare_threshold'] = None

    try:
        with psycopg.connect(**connect_kwargs) as conn:
            with conn.cursor() as cur:
                cur.execute(READ_ONLY_QUERY)
                row = cur.fetchone()
                return True, f'db={row[0]}, user={row[1]}, version={row[2]}'
    except Exception as exc:
        return False, _scrub_secrets(f'{type(exc).__name__}: {exc}', (password,))


def test_sqlalchemy_connection(
    *,
    host: str,
    port: int,
    dbname: str,
    user: str,
    password: str,
    raw_database_url: str | None = None,
    sslmode: str = 'require',
) -> tuple[bool, str]:
    """Test SQLAlchemy + psycopg 3 using the project's normalize_postgresql_url and engine options."""
    if raw_database_url:
        pg_uri = mig.normalize_postgresql_url(raw_database_url)
    else:
        url_obj = URL.create(
            drivername='postgresql+psycopg',
            username=user,
            password=password,
            host=host,
            port=port,
            database=dbname,
        )
        pg_uri = url_obj.render_as_string(hide_password=False)

    engine_opts = mig.build_pg_engine_options()
    engine_opts['connect_args'] = {
        **engine_opts.get('connect_args', {}),
        'sslmode': sslmode,
        'connect_timeout': 10,
    }
    if port == 6543:
        engine_opts['connect_args']['prepare_threshold'] = None

    engine = create_engine(pg_uri, **engine_opts)
    secrets = (password, raw_database_url or '', pg_uri)
    try:
        with engine.connect() as conn:
            row = conn.execute(text(READ_ONLY_QUERY)).fetchone()
            return True, f'db={row[0]}, user={row[1]}, version={row[2]}'
    except Exception as exc:
        return False, _scrub_secrets(f'{type(exc).__name__}: {exc}', secrets)
    finally:
        engine.dispose()


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description='Read-only diagnostic script for Supabase PostgreSQL authentication.'
    )
    parser.add_argument('--project-ref', default=DEFAULT_PROJECT_REF, help='Supabase project reference ID.')
    parser.add_argument('--host', default=DEFAULT_POOLER_HOST, help='PostgreSQL/Supavisor hostname.')
    parser.add_argument('--port', type=int, default=DEFAULT_PORT, help='Port (5432 session pooler, 6543 transaction pooler).')
    parser.add_argument('--user', default=None, help='Database username (defaults to postgres.<project-ref> for pooler).')
    parser.add_argument('--dbname', default=DEFAULT_DBNAME, help='Database name (default: postgres).')
    parser.add_argument('--sslmode', default='require', help='SSL mode (default: require).')
    parser.add_argument(
        '--from-env',
        action='store_true',
        help='Parse and test the current DATABASE_URL environment variable instead of prompting.',
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    env_audit = inspect_environment_sources()
    print('=== 1. ENVIRONMENT & PROJECT CONFIG AUDIT ===')
    print(f"Process DATABASE_URL : {env_audit['process_DATABASE_URL']}")
    print(f"Dotenv DATABASE_URL  : {env_audit['dotenv_DATABASE_URL']} (note: migrate_sqlite_to_supabase.py does NOT load .env)")
    print(f"Configured DB_SSLMODE: {env_audit['DB_SSLMODE']}")

    raw_env_url: str | None = None
    if args.from_env:
        raw_env_url = os.environ.get('DATABASE_URL', '').strip()
        if not raw_env_url:
            print('STAGE_FAILED [ENV]: --from-env was requested, but DATABASE_URL is unset in this process.', file=sys.stderr)
            return 2
        if raw_env_url.startswith('sqlite'):
            print('STAGE_FAILED [ENV]: DATABASE_URL points to SQLite rather than PostgreSQL.', file=sys.stderr)
            return 2
        parsed = urlsplit(raw_env_url)
        host = parsed.hostname or ''
        port = parsed.port or DEFAULT_PORT
        user = unquote(parsed.username or '')
        password = unquote(parsed.password or '')
        dbname = (parsed.path or '/postgres').lstrip('/') or DEFAULT_DBNAME
        sslmode = args.sslmode
    else:
        host = args.host.strip()
        port = int(args.port)
        user = (args.user or f'postgres.{args.project_ref}').strip()
        dbname = args.dbname.strip()
        sslmode = args.sslmode.strip()
        if not sys.stdin.isatty():
            print('Interactive prompt requested without a TTY; enter password carefully or run interactively in PowerShell.')
        password = getpass.getpass(f'Enter PostgreSQL password for {user}@{host}:{port} (hidden): ')

    print('\n=== 2. TARGET CONNECTION PARAMETERS (NO SECRETS) ===')
    print(f'Hostname         : {host}')
    print(f'Port             : {port}')
    print(f'Database         : {dbname}')
    print(f'Username         : {user}')
    print(f'Password present : {bool(password)}')
    print(f'SSL mode         : {sslmode}')

    if not password:
        print('STAGE_FAILED [CREDENTIALS]: Empty password provided.', file=sys.stderr)
        return 2

    print('\n=== 3. DNS RESOLUTION & TCP CONNECTIVITY ===')
    tcp_ok, ips, tcp_status = check_dns_and_tcp(host, port)
    print(f'Resolved IPs     : {ips}')
    print(f'TCP status       : {tcp_status}')
    if not tcp_ok:
        stage = 'DNS' if tcp_status.startswith('DNS_FAILED') else 'TCP'
        print(f'STAGE_FAILED [{stage}]: {tcp_status}', file=sys.stderr)
        return 1

    print('\n=== 4. DIRECT PSYCOPG 3 AUTHENTICATION (BYPASSING URL PARSER) ===')
    psy_ok, psy_msg = test_direct_psycopg(
        host=host,
        port=port,
        dbname=dbname,
        user=user,
        password=password,
        sslmode=sslmode,
    )
    print(f'Direct psycopg 3 : {"SUCCESS" if psy_ok else "FAILED"} -> {psy_msg}')

    print('\n=== 5. SQLALCHEMY + PSYCOPG 3 AUTHENTICATION (PROJECT CONFIG) ===')
    sa_ok, sa_msg = test_sqlalchemy_connection(
        host=host,
        port=port,
        dbname=dbname,
        user=user,
        password=password,
        raw_database_url=raw_env_url,
        sslmode=sslmode,
    )
    print(f'SQLAlchemy URL   : {"SUCCESS" if sa_ok else "FAILED"} -> {sa_msg}')

    print('\n=== 6. DIAGNOSIS SUMMARY ===')
    if psy_ok and sa_ok:
        print('RESULT: PostgreSQL read-only authentication SUCCEEDED cleanly (both direct psycopg 3 and SQLAlchemy).')
        return 0
    if psy_ok and not sa_ok:
        print('RESULT: Direct psycopg 3 SUCCEEDED while SQLAlchemy URL parsing FAILED -> URL encoding/parsing issue isolated.')
        return 1

    print('RESULT: Authentication FAILED at direct psycopg 3 level (keyword params, zero URL encoding/PowerShell escaping).')
    print('Check whether the password matches the active Supabase Dashboard DB password, whether Supavisor auth cache is stale, or whether pooler hostname/project-ref matches Dashboard -> Connect.')
    return 1


if __name__ == '__main__':
    raise SystemExit(main())
