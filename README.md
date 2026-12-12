# Ceatherion 2026 — Photo Finder | COSC

A privacy-first event photo finder built by **COSC** for **Ceatherion 2026**, using **Vite + React + Tailwind CSS**, **Google Drive** for photo hosting, **Vercel Serverless Functions** for fast Int8 binary vector matching, and **ONNX Runtime Web** for on-device face detection and embedding extraction.

## Features & Privacy

- **Live Face Scan:** Attendees open the app and scan their face using their device camera to instantly find event photos they appear in.
- **On-Device Processing:** Face detection and embedding extraction run strictly in the browser—no selfie images ever leave the user's device. Only the numeric face embedding is sent to `POST /api/match`.
- **Compact Int8 Binary Index:** Photo Drive IDs and face counts are stored in `data/meta.json` and quantized Int8 face vectors in `data/faces.bin`, kept out of `public/` and client bundles.
- **Dev-Only Indexer:** `/admin-index` is only enabled in development (`import.meta.env.DEV === true`) and redirects to `/` in production builds.
- **Gallery & Lightbox:** Mobile-friendly photo gallery with pinch/double-tap/wheel zoom, swipe navigation, and one-click photo download.

---

## 1. Local Setup

```bash
npm install
cp .env.example .env
```

Start the local dev server:

```bash
npm run dev
```

---

## 2. Export Google Drive Image IDs (Drive API v3)

1. Upload your event photos to a Google Drive folder (nested subfolders are supported).
2. Share that Google Drive folder with **"Anyone with the link" -> "Viewer"** so matched guests can view thumbnails and download originals without logging in.
3. Open [Google Apps Script](https://script.google.com/), create a new project, and paste `scripts/export_drive_ids.gs`.
4. In the Apps Script editor left sidebar, click **Services (`+`) -> Drive API -> Version `v3` -> Add**.
5. Copy the folder ID from your Drive folder URL (`https://drive.google.com/drive/folders/<FOLDER_ID>`) and paste it into `FOLDER_ID` at the top of the script.
6. Run `exportDriveImageIds()` and approve Drive permissions.
7. Download `drive_files.json` from the root of your **My Drive**.

---

## 3. Index Photos & Calibrate (`/admin-index`)

With `npm run dev` running, open `http://localhost:5173/admin-index` in a desktop browser:

1. **Tab A — Batch Photo Indexer:**
   - **Step 1:** Upload `drive_files.json`.
   - **Optional Checkpoint Resume:** Load an existing `meta.json` + `faces.bin` pair to skip already-indexed Drive IDs automatically.
   - **Step 2:** Paste your local photos folder path and click **Load Folder Path** (or use **Choose Photo Folder** / **Choose Image Files** / drag-and-drop).
   - **Step 3:** Click **Start Indexing**, then click **Download Both (Checkpoint)** and move `meta.json` and `faces.bin` into `data/`.
2. **Tab B — Threshold Calibrator:**
   - Uses Tab A's in-memory index automatically, or loads `data/meta.json` + `data/faces.bin`.
   - Upload a test selfie or snap one from your webcam and tune `MATCH_THRESHOLD` (`0.30`–`0.90`, default `0.58`).
   - Save your calibrated `MATCH_THRESHOLD` in `.env` and Vercel environment variables.

---

## 4. Deploy to Vercel

1. Commit your updated `data/meta.json` and `data/faces.bin` and push to GitHub.
2. Import the repository into [Vercel](https://vercel.com/) (framework preset: **Vite**). `vercel.json` automatically bundles `data/{meta.json,faces.bin}` into `api/match.js` and configures SPA rewrites.
3. In **Vercel Project Settings -> Environment Variables**, set `MATCH_THRESHOLD` (default `0.58`) and deploy.
