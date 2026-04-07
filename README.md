# DeSo On-chain JS Demo

A small Vite-based demo app that shows how JavaScript code can be **uploaded to the DeSo blockchain**, reconstructed from multiple posts, and then **loaded and executed in the browser**.

This project has two parts:

1. **Launcher app** – handles DeSo Identity login, uploads JavaScript as chunked posts, creates a manifest post, then loads the stored code back from chain.
2. **On-chain module** – a standalone ES module (`src/onchain-app.js`) that is stored on DeSo and executed dynamically in the browser.

The included on-chain example renders a simple UI that lets a logged-in user publish a post to DeSo.

---

## What this project demonstrates

- Login with **DeSo Identity**
- Requesting DeSo permissions for posting
- Uploading JavaScript source to DeSo in **multiple chunk posts**
- Creating a **manifest post** that references all chunk hashes
- Rebuilding the original file from chunk posts
- Verifying integrity with **SHA-256**
- Dynamically importing the reconstructed JavaScript module in the browser
- Running a blockchain-hosted app inside a local launcher UI

---

## Tech stack

- **Vite**
- **Vanilla JavaScript (ES modules)**
- **deso-protocol**
- **DeSo Identity**
- Direct calls to DeSo node REST endpoints for post lookup

---

## Project structure

```text
.
├─ index.html
├─ package.json
├─ vite.config.js
└─ src/
   ├─ main.js           # Launcher app: login, upload, manifest loading, execution
   ├─ onchain-app.js    # Example JS module intended to be stored on-chain
   └─ style.css         # Minimal styling
```

---

## How it works

### 1. Upload flow

The launcher takes the contents of `src/onchain-app.js` and:

- converts the file to bytes
- calculates a SHA-256 hash
- splits the file into chunks
- stores each chunk in a separate DeSo post using `PostExtraData`
- creates a final **manifest post** that contains:
  - app name
  - version
  - SHA-256 hash
  - upload ID
  - list of chunk post hashes

### 2. Run flow

When a manifest hash is entered, the launcher:

- fetches the manifest post from the DeSo node
- parses the chunk post hashes from the manifest body
- fetches all chunk posts
- reassembles the original JavaScript file
- verifies the SHA-256 checksum
- creates a browser `Blob` URL
- dynamically imports the module
- calls its exported `init()` function

---

## Why direct REST calls are used for reading posts

The app still uses `deso-protocol` for:

- Identity login
- permission handling
- `submitPost`

For reading posts by hash, the project uses direct node REST requests instead of relying only on the SDK wrapper. This avoids compatibility issues between SDK versions when fetching individual posts.

Used endpoints:

- `POST /api/v0/get-single-post`
- `POST /api/v0/get-posts-for-public-key`

---

## Installation

```bash
npm install
```

## Development

```bash
npm run dev
```

The Vite dev server is configured to run on:

```text
http://localhost:5173
```

## Production build

```bash
npm run build
```

## Preview production build

```bash
npm run preview
```

---

## Usage

### Step 1 — Login

Open the app and log in with DeSo Identity.

### Step 2 — Upload JavaScript to DeSo

Paste the contents of `src/onchain-app.js` into the upload textarea.

Enter:

- **name** – app name
- **version** – any version string

Click **Upload JS to DeSo**.

If successful, the app returns:

- `manifestHash`
- `sha256`
- number of chunks
- `uploadId`

### Step 3 — Load and run the on-chain module

Paste the returned `manifestHash` into the run section.

Optionally enter the expected owner public key for an extra ownership check.

Click **Load & Run**.

The module is then reconstructed from blockchain data and mounted into the page.

---

## Included on-chain demo module

The provided `src/onchain-app.js` exports:

```js
export async function init({ mountId = "onchain-root" } = {})
```

This example module:

- subscribes to DeSo Identity state
- allows login/logout
- lets the user write a post
- submits the post with `submitPost()`
- displays the resulting `PostHashHex`

It is intentionally simple so it can be used as a starting point for more advanced on-chain applications.

---

## Security and validation notes

This demo includes a few important safeguards:

- **SHA-256 verification** ensures the reconstructed module matches the originally uploaded file
- Optional **owner public key check** helps verify the manifest and chunk posts came from the expected account
- The launcher refuses to run a module if:
  - the manifest is invalid
  - chunk metadata is missing
  - reconstructed code fails checksum validation
  - the module does not export `init()`

That said, dynamically executing JavaScript fetched from chain is inherently sensitive. Only run manifests you trust.

---

## Current limitations

- This is a **demo/prototype**, not a hardened production app
- The upload UI expects the JavaScript source to be pasted manually into the textarea
- The on-chain module cannot use npm imports directly; it must be self-contained browser-executable code
- The launcher depends on a reachable DeSo node (`https://node.deso.org` in the current code)
- Large files will be split into many posts, which increases upload time and permission needs
- Styling is intentionally minimal

---

## Possible next improvements

- File upload instead of manual paste
- Manifest history / version browser
- Better error messages and status progress UI
- Support for CSS/assets alongside JavaScript
- Safer sandboxing model for executed modules
- Support for multiple on-chain apps in one launcher

---

## Package info

From `package.json`:

- package name: `deso-onchain-js-demo`
- version: `1.0.3`

---

## License

No license file is currently included in this repository.
Add a license before publishing publicly if needed.
