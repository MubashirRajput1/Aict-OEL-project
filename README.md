# MediPulse Campus

Smart campus first-aid and medical inventory portal with role-based access, batch-level FEFO stock rotation, automated expiry/low-stock alerts, and PDF audit reporting.

## Quick start

```bash
cd medpulse-campus
npm install
npm run seed
npm start
```

Open `http://localhost:3000`.

The seed script is idempotent for first-time setup. If the database already has users, it will not wipe them unless you explicitly run:

```bash
npm run seed -- --force
```

## Demo logins

| Role | Email | Password | Access |
| --- | --- | --- | --- |
| Admin | `admin@medpulse.edu` | `Admin@123` | Full clinic administration, inventory, users, reports |
| Staff | `staff@medpulse.edu` | `Staff@123` | Intake, checkout, alerts, audit logs, PDF exports |
| Viewer | `viewer@medpulse.edu` | `View@123` | Read-only inventory availability and first-aid kit locations |

## Stack

- Frontend: semantic HTML5, Tailwind CSS via CDN, Vanilla JavaScript ES6+, Lucide icons, Chart.js
- Backend: Node.js + Express.js
- Database: SQLite via `better-sqlite3` with SQL migration files and seed script
- Auth: JWT in HTTP-only cookie, `bcryptjs` password hashing
- PDF: `pdfkit` audit report generation

## Project structure

```text
medpulse-campus/
├── public/
│   ├── css/app.css
│   ├── js/app.js
│   └── index.html
├── src/
│   ├── db/
│   │   ├── migrations/001_initial.sql
│   │   ├── index.js
│   │   ├── migrate.js
│   │   └── seed.js
│   ├── middleware/auth.js
│   ├── routes/
│   ├── services/
│   └── utils/
├── server.js
└── package.json
```

## Core workflows

- **Stock intake** creates a batch with supplier, expiry date, and quantity, then writes an `INTAKE` audit record.
- **Checkout** deducts from the oldest non-expired batch first (FEFO), blocks expired batches automatically, and writes one `CHECKOUT` audit row per batch consumed.
- **Expired disposal** removes expired stock and writes an `EXPIRED_DISPOSAL` audit record.
- **Adjustments** correct batch quantity/metadata and write an `ADJUSTMENT` audit record.
- **Alerts** are computed live for expired batches, batches expiring within 30 days, and items at/below minimum threshold.
- **Audit PDF** exports filtered movement history with clinic header, generation timestamp, summary metrics, and a structured table.

## Useful commands

```bash
npm run migrate   # apply SQL migrations
npm run seed      # seed demo clinic data
npm run setup     # migrate + seed
npm start         # start production-style server
```

## Environment variables

Copy `.env.example` to `.env` and customize if needed:

```env
PORT=3000
DATABASE_PATH=./data/medpulse.db
JWT_SECRET=change-me-to-a-long-random-string
NODE_ENV=development
```

For production, set a long random `JWT_SECRET` and `NODE_ENV=production`.

## API overview

- `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- `GET /api/dashboard`
- `GET /api/inventory/items`, `GET /api/inventory/items/:id`, `GET /api/inventory/batches`
- `POST /api/inventory/items` and `PUT/DELETE /api/inventory/items/:id` — admin only
- `POST /api/inventory/intake`, `POST /api/inventory/checkout`, `POST /api/inventory/batches/:id/dispose` — admin/staff
- `PATCH /api/inventory/batches/:id` — admin only
- `GET /api/alerts`, `GET /api/alerts/count` — admin/staff
- `GET /api/audit-logs` — admin/staff
- `GET /api/reports/audit-pdf` — admin/staff PDF export
- `GET/POST/PUT/DELETE /api/users` — admin only
- `GET /api/first-aid-kits` — authenticated users

## PostgreSQL migration notes

The schema is intentionally relational and simple to port:

- Replace `better-sqlite3` with `pg` or an ORM such as Prisma/Drizzle.
- Convert `INTEGER PRIMARY KEY AUTOINCREMENT` to `SERIAL`/`GENERATED ALWAYS AS IDENTITY`.
- Convert `TEXT` timestamps to `TIMESTAMPTZ`.
- Keep the same table names and relationships: `users`, `items`, `batches`, `first_aid_kits`, `audit_logs`.
- Move SQL migrations from `src/db/migrations` into your PostgreSQL migration runner.
