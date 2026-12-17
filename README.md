<div align="center">

# Filipee's Bistro POS

**Point-of-Sale and Inventory Management System with Sales Analytics and Decision Support**

A multi-branch web system for taking orders, receiving payments, tracking ingredient stock and reviewing sales, built for Filipee's Bistro.

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Open-success?style=for-the-badge)](https://https://filipeesbistro.com/)

![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A5%2020-339933?logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Supabase-4169E1?logo=postgresql&logoColor=white)
![Vercel](https://img.shields.io/badge/Frontend-Vercel-000000?logo=vercel&logoColor=white)
![Railway](https://img.shields.io/badge/Backend-Railway-0B0D0E?logo=railway&logoColor=white)

<br />

<img src="docs/screenshots/login.png" alt="Filipee's Bistro POS login page" width="800" />

</div>

---

## Table of Contents

- [Overview](#overview)
- [Key Features](#key-features)
- [User Roles](#user-roles)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Testing](#testing)
- [Deployment](#deployment)
- [Documentation](#documentation)
- [Security](#security)

## Overview

Filipee's Bistro POS unifies sales and inventory data across business branches. Cashiers process dine-in, take-out and delivery orders, and each sale automatically deducts ingredients from the branch stock through a Bill of Materials (BOM). The Owner monitors every branch from one dashboard and receives rule-based recommendations, written up as prioritized advice by Google Gemini, for purchasing and stock transfers.

**Live system:** [https://https://filipeesbistro.com/](https://https://filipeesbistro.com/)

## Key Features

| Area | Highlights |
|---|---|
| **Point of Sale** | Dine-in, take-out and delivery orders; table and guest count; item notes; containers; Senior/PWD discount; pay now or pay later; digital receipts |
| **Payments** | Cash with change computation; GCash with reference number and proof photo |
| **Tables and Orders** | Color-coded table status, bill settlement, table clearing, party merge and transfer, order search by status and payment |
| **Inventory** | Per-branch stock, reorder levels and low-stock status, delivery, spoilage and count records with a full audit history, branch-to-branch stock transfers |
| **Bill of Materials** | Automatic ingredient deduction on each sale |
| **Food Costing** | Cost per dish from current ingredient prices |
| **Owner Dashboard** | Sales, transactions, stock and branch comparison for a chosen period; daily Summary report; expense entry; CSV export |
| **Analytics** | Moving-average demand trend, procurement recommendations, stock-transfer suggestions, branch activity flag |
| **AI Insights** | Gemini-written advice based on the rule-based figures, with a daily request cap and a rule-based fallback |
| **Receipt Printing** | Print window, WebUSB or Web Bluetooth (BLE) to 58 mm thermal printers |
| **Administration** | Staff accounts, branch and table layout, receipt and analytics settings |

## User Roles

| Role | Sign-in page | Access |
|---|---|---|
| **Owner** | Owner page | All branches and all modules |
| **Cashier** | Cashier page | Own branch: POS, Tables, Orders, Printer setup. Limited to shift hours |
| **Kitchen** | `/kitchen-login` | Own branch: Inventory (no costs) and Shopping list. Limited to shift hours |

Access is enforced on the server. The Kitchen role is deny-by-default: any endpoint not on its allow-list returns `403`.

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite, React Router, TanStack Query, React Hook Form, Zod, Chart.js, html2canvas |
| Backend | Node.js 20+, Express 5, `pg`, JSON Web Tokens, bcrypt, Helmet, express-rate-limit, Multer, Sharp |
| Database | PostgreSQL on Supabase |
| File storage | Supabase Storage (`menu-images`, `payment-proofs`) |
| AI | Google Gemini API |
| Testing | Vitest, Supertest |
| Hosting | Vercel (frontend), Railway (backend), Supabase (database and storage) |

## Project Structure

```text
Capstone/
├─ backend/
│  ├─ src/
│  │  ├─ config/         Environment and database connection
│  │  ├─ controllers/    Request handlers
│  │  ├─ middleware/     Authentication, roles, validators, uploads
│  │  ├─ migrations/     Seed data (accounts, branches, menu, ingredients, containers)
│  │  ├─ models/         Database queries
│  │  ├─ routes/         API routes
│  │  ├─ services/       AI, analytics, image and proof storage
│  │  └─ utils/          Forecasting, pricing, permissions, shifts
│  ├─ tests/             Unit and integration tests
│  ├─ Database_Schema.sql
│  ├─ Database_Backup.sql
│  ├─ app.js
│  └─ server.js
└─ frontend/
   ├─ src/
   │  ├─ api/            API client modules
   │  ├─ components/     Shared UI components
   │  ├─ hooks/          Data and device hooks
   │  ├─ pages/          Cashier, Kitchen and Owner screens
   │  └─ utils/          Formatting, pricing, direct printing
   └─ vercel.json
```

## Getting Started

### Prerequisites

- Node.js 20 or later and npm
- A PostgreSQL database (a Supabase project, or local PostgreSQL)
- A Supabase project for file storage
- Optional: a Google AI Studio API key for AI insights

### 1. Clone the repository

```bash
git clone https://github.com/<your-username>/<your-repository>.git
cd <your-repository>
```

### 2. Set up the database

Choose one option. The commands use your connection string as `<DATABASE_URI>`.

**Option A: restore the full backup (keeps existing data)**

```bash
psql "<DATABASE_URI>" -f backend/Database_Backup.sql
```

**Option B: create the schema, then seed the initial data**

```bash
psql "<DATABASE_URI>" -f backend/Database_Schema.sql
cd backend/src/migrations
psql "<DATABASE_URI>" -f 001_init_user.sql
psql "<DATABASE_URI>" -f 002_add_menu.sql
psql "<DATABASE_URI>" -f 003_add_additional_menu.sql
psql "<DATABASE_URI>" -f 004_ingredient.sql
psql "<DATABASE_URI>" -f 005_container_size.sql
```

Run the migrations once, in order, on a new database only.

### 3. Create the storage buckets

In Supabase Storage, create `menu-images` (public) and `payment-proofs` (private).

### 4. Run the backend

```bash
cd backend
npm install
cp .env.example .env     # then fill in the values below
npm run dev
```

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URI` | Yes | PostgreSQL connection string |
| `JWT_SECRET` | Yes | Long random string used to sign sessions |
| `NODE_ENV` | Yes | `development` or `production` |
| `CLIENT_URL` | Yes | Allowed frontend origin(s), comma-separated, no trailing slash |
| `SUPABASE_URL` | Yes | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Supabase service role key (keep secret) |
| `SUPABASE_BUCKET` | No | Menu image bucket. Default `menu-images` |
| `SUPABASE_PROOF_BUCKET` | No | Payment proof bucket. Default `payment-proofs` |
| `PORT` | No | Default `3000` |
| `GEMINI_API_KEY` | For AI | Google AI Studio key |
| `AI_ENABLED` | No | Set `false` to disable AI insights |
| `AI_DAILY_CAP` | No | Daily AI request limit. Default `30` |

### 5. Run the frontend

```bash
cd frontend
npm install
echo "VITE_API_BASE=http://localhost:3000" > .env
npm run dev
```

Open the address printed by Vite. `VITE_API_BASE` must match the backend port.

## Testing

```bash
cd backend
cp .env.test.example .env.test   # set TEST_DATABASE_URL
npm test                         # unit and integration tests
npm run test:unit                # unit tests only
```

> **Warning:** the test database is wiped on every run. Use a local or empty database and never point it at production data.

## Deployment

| Component | Platform | Settings |
|---|---|---|
| Frontend | Vercel | Root `frontend`, build `npm run build`, output `dist`, variable `VITE_API_BASE` |
| Backend | Railway | Root `backend`, start `npm start`, variables as listed above, health check `/api/health` |
| Database and storage | Supabase | Session pooler connection string, two storage buckets |

Update the backend address in the `connect-src` directive of `frontend/vercel.json` so the browser is allowed to reach your API. Full steps are in the [Installation and Deployment Guide](docs/Installation_and_Deployment_Guide.pdf).

## Documentation

- [Installation and Deployment Guide](docs/Installation_and_Deployment_Guide.pdf)
- [User Manual](docs/User_Manual.pdf)

## Security

- Passwords are hashed with bcrypt and sessions use signed JSON Web Tokens.
- Role-based access control is enforced on the server. Cashier and Kitchen accounts are bound to one branch and its shift hours.
- Sign-in attempts are rate limited, and accounts can be unlocked by the Owner.
- Cost and price fields are removed from Kitchen responses on the server.
- Payment proof images are private and opened through short-lived signed links.
- Never commit `.env` files or the Supabase service role key.

---

<div align="center">

Developed as a capstone project for Filipee's Bistro.

</div>
