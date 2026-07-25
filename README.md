# ⚡️ Image Optimizer & AI Processing API

A high-performance, asynchronous Node.js API for on-the-fly image manipulation, AI background removal, and multi-tier edge caching.

Built to handle heavy image processing workloads without blocking the main server thread, this project uses **BullMQ** for background task queuing and seamlessly routes cached assets via **Redis** (local) or **Cloudflare KV/R2** (edge).

## ✨ Key Features

* **Real-time Transformations:** Resize, reformat (`avif`, `webp`, `png`, `jpeg`), and apply visual filters (`grayscale`, `blur`) instantly using `sharp`.
* **AI Background Removal:** Local, GPU-free background removal powered by `@imgly/background-removal-node`.
* **AI Image Captioning:** Automatic visual context generation using Cloudflare's Moondream AI model.
* **Smart Polling & Instant Cache Bypass:** Returns instant direct-file responses for cached assets while utilizing a non-blocking queue (BullMQ) for heavy AI tasks.
* **Multi-Tier Caching & Storage:** Supports saving processed images locally (with Redis metadata mapping) or distributing them globally via Cloudflare R2 (with KV metadata mapping).
* **Built-in UI Playground:** Includes a sleek HTML frontend for building URLs, testing POST requests, and previewing images dynamically.

---

## 🛠 Tech Stack

* **Backend:** Node.js, Express
* **Image Processing:** Sharp, @imgly/background-removal-node
* **Queues & Workers:** BullMQ, Redis (`ioredis`)
* **Storage & Edge Caching:** Cloudflare R2 (S3 API), Cloudflare KV
* **AI Models:** Cloudflare AI API
* **Testing:** Jest

---

## 🚀 Getting Started

### Prerequisites

* Node.js (v18+ recommended)
* Docker & Docker Compose (for running Redis easily)
* A Cloudflare account (if utilizing R2/KV/AI features)

### 1. Clone the repository

```bash
git clone https://github.com/yourusername/image-optimizer-api.git
cd image-optimizer-api

```

### 2. Install Dependencies

```bash
npm install

```

### 3. Environment Variables

Create a `.env` file in the root directory. If you are using `dotenvx`, it will automatically pick this up.

```env
# Server
PORT=3000

# Redis Connection (Required for BullMQ)
REDIS_URL=redis://localhost:6379

# Cloudflare Configuration (Required for S3/AI options)
CF_ACCOUNT_ID=your_32_character_account_id
CF_API_TOKEN=your_cloudflare_api_token
R2_ACCESS_KEY_ID=your_r2_access_key
R2_SECRET_ACCESS_KEY=your_r2_secret_key
R2_BUCKET_NAME=your-bucket-name
R2_PUBLIC_URL=https://your-public-r2-domain.com
KV_NAMESPACE_ID=your_kv_namespace_id

```

### 4. Start the Application

**Using Docker (Recommended):**
Download the compose.yml file from the repository.
Starts both the Node application and a Redis container.

```bash
docker-compose up -d

```

**Local Development:**
Ensure you have a Redis instance running locally, then start the server.

```bash
npm run dev

```

Visit `http://localhost:3000` to access the interactive UI Playground.

---

## 📖 API Documentation

### 1. Process an Image (GET /  tag usage)

Processes the image synchronously (or serves instantly from cache) and returns the raw image file. Ideal for direct use inside HTML `<img src="...">` tags.

**Endpoint:** `GET /process`

### 2. Process an Image (POST / API usage)

Queues the image for processing and returns a background tracking ID. Ideal for frontend single-page applications.

**Endpoint:** `POST /process`

```json
// Request Body
{
  "imgUrl": "https://example.com/photo.jpg",
  "width": 800,
  "format": "webp",
  "job": "remove-bg",
  "source": "s3"
}

```

### Request Parameters

| Parameter | Type | Default | Description |
| --- | --- | --- | --- |
| `imgUrl` | String | *Required* | The absolute URL of the source image. |
| `width` | Integer | Original | Resize width in pixels. |
| `height` | Integer | Original | Resize height in pixels. |
| `format` | String | `avif` | Target output format (`avif`, `webp`, `jpeg`, `png`). |
| `filter` | String | `none` | Visual filters to apply (`grayscale`, `blur`). |
| `job` | String | `none` | AI tasks to run (e.g., `remove-bg`). |
| `caption` | Boolean | `false` | Pass `true` to generate an AI caption in the headers. |
| `source` | String | `local` | Storage target (`local` for server filesystem, `s3` for R2). |

---

## 🧪 Testing

The project uses **Jest** for unit testing, completely mocking out external dependencies (Redis, S3, File System, AI models) for safe, fast execution.

```bash
# Run all test suites
npm test

# Run tests with coverage report
npm test -- --coverage

```

### Test Suites Included:

* **`imageController.spec.js`**: Validates request routing, cache hits, queue triggering, and status polling.
* **`imageService.spec.js`**: Validates logic for cache lookups, data hashing, and routing workflows.
* **`externalServices.spec.js`**: Validates S3 uploads, Redis insertion, and Cloudflare AI fetching.
* **`imageProcessor.spec.js`**: Validates `sharp` transformations and AI background removal pipelines.
