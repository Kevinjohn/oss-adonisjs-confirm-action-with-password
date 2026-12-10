# Decisions

## SQLite and PostgreSQL test coverage

The checks workflow runs the same coverage-gated suite on SQLite and PostgreSQL 16. The
database configuration belongs to the host application, so the PostgreSQL driver is a
development dependency of this package. PostgreSQL fixtures create a schema per app and
share it only when two fixtures deliberately connect to the same database.

Confirmation deadlines and spend times are integer epoch milliseconds. Issuance writes them as
numbers. Spend and prune compare them in SQL, so PostgreSQL's string representation of
selected `bigint` values does not enter the service's time calculations. The migration and
integration tests verify the session foreign key, its cascade, the timestamp constraints,
and affected row counts on both drivers' normal query paths.

Account Kit serialises protected operations for the same account. Prune runs each of its
deletes in a separate transaction to avoid retaining locks across scans that can overlap
issuance's per-session cleanup.
