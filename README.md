# Tharun Scientifics E-Store

Full-stack scientific and laboratory supplies e-commerce platform for **Tharun Scientifics** (Kadapa, Andhra Pradesh). Built with React, Vite, Tailwind CSS, Express, Node.js SQLite (`node:sqlite`), Firebase Customer Authentication, and optional server-side Gemini AI tooling.

## Key Features

- **Storefront & Live Search**: Category browsing, real-time search across SKUs/barcodes/names, compliance notices for hazardous or restricted chemicals, light/dark theme support, and responsive cart & checkout.
- **Manual UPI QR + Institutional Quote & COD Checkout**: Displays the store's official UPI QR code uploaded via Admin Settings, captures payment screenshots and UTR reference IDs (saved privately outside public static folders as `Payment Verification Pending`), plus Cash on Delivery and Institutional Quote Requests.
- **Admin Portal (`/admin` / `/admin/login`)**:
  - Secure scrypt-hashed admin authentication with session cookies, password change, and owner Google reset.
  - Product & Inventory Management synced with online orders and **Quick Offline Sale** (with stock deduction, returns, and adjustment audit trail).
  - **Code 128 Barcode & Label Printing**: Unique SKU & Code 128 barcode generation, camera/USB scanner support, and printable PDF sticker sheets (`pdf-lib`).
  - **Catalogue Import**: Upload PDF, Excel (`.xlsx`), or CSV catalogues and extract product rows into staging review.
  - **Brand Logo, Store Settings & Website Content**: Dedicated multipart logo upload, UPI QR upload, GST/delivery settings, FAQs, and store policies.
  - **Tharun AI Assistant**: Storefront shopping assistant and admin inventory assistant (confirm-before-commit stock proposals).

## Environment Variables

Copy `.env.example` to `.env` for local development or configure secrets in your hosting platform:

| Variable | Description | Default |
| --- | --- | --- |
| `PORT` | HTTP server listen port | `3000` |
| `HOST` | Bind interface | `0.0.0.0` |
| `NODE_ENV` | Set `production` to serve built `dist/` bundle | `development` |
| `APP_URL` | Public deployment URL | `http://localhost:3000` |
| `DATA_DIR` | Directory for `tharun_scientific.db` & private `payment_proofs/` | `./data` |
| `UPLOADS_DIR` | Directory for `/uploads` (brand logo, product images, catalogues) | `./uploads` |
| `GEMINI_API_KEY` | Google Gemini API key for AI chat & PDF extraction | — |
| `SESSION_SECRET` | Random secret for HMAC session hashing (auto-persisted if omitted) | — |
| `ADMIN_EMAIL` / `ADMIN_PASSCODE` | Optional env-based admin credentials overriding SQLite claimed account | — |

## Persistence Notes (Production)

- **SQLite & Payment Proofs**: Stored inside `DATA_DIR` (`tharun_scientific.db` and `payment_proofs/`). Mount a persistent disk volume at `DATA_DIR` in production.
- **Uploaded Assets**: Brand logos, UPI QR images, product photos, and supplier catalogues live in `UPLOADS_DIR`. Mount a persistent volume at `UPLOADS_DIR` so uploads survive redeploys.
- **GitHub Hygiene**: Runtime `.db`, `-wal`/`-shm`, `payment_proofs/`, `.env`, `node_modules/`, and `dist/` are excluded via `.gitignore`.

## Scripts

```bash
npm install          # Install dependencies
npm run dev          # Start Express + Vite dev server on port 3000
npm run lint         # TypeScript check (tsc --noEmit)
npm run lint:rules   # Validate firestore.rules
npm run build        # Build production frontend into dist/
npm run start:prod   # Start production Express server serving dist/
```
