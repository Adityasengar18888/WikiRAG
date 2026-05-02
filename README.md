# 🌐 WikiRAG — AI-Powered Wikipedia Q&A

**Get cited, factual answers from Wikipedia using semantic search and retrieval-augmented generation.**

WikiRAG fetches Wikipedia articles on-demand, chunks and embeds them for semantic search, and generates cited answers using Google Gemini — all through a premium chat interface.

---

## ✨ Features

- 🔍 **Semantic Search** — Find relevant Wikipedia passages even with natural language questions
- 📚 **Cited Answers** — Every answer includes `[1]`, `[2]` citations linked to source Wikipedia articles
- ⚡ **Streaming Responses** — See answers generated token-by-token in real time
- 🧠 **Conversation Memory** — Follow-up questions understand context from previous exchanges
- 🌓 **Dark/Light Mode** — Premium glassmorphic UI with smooth theme transitions
- 📱 **Responsive Design** — Works seamlessly on desktop, tablet, and mobile
- 🆓 **100% Free** — Uses Google Gemini free tier for both embeddings and generation

---

## 🏗️ Architecture

```
User → Web UI → FastAPI Backend
                    ↓
            Query Embedding (Gemini)
                    ↓
            Vector Search (ChromaDB)
                    ↓
            Wikipedia API (fallback for new articles)
                    ↓
            Prompt + LLM Generation (Gemini 2.0 Flash)
                    ↓
            Streaming Answer + Citations → User
```

---

## 🚀 Quick Start

### Prerequisites

- **Python 3.10+**
- **Google Gemini API Key** (free) — Get one at [aistudio.google.com](https://aistudio.google.com/apikey)

### 1. Setup

```bash
# Navigate to the project
cd "path/to/WikiRAG"

# Create virtual environment
python -m venv venv

# Activate (Windows)
venv\Scripts\activate

# Install dependencies
pip install -r backend/requirements.txt
```

### 2. Configure API Key

Edit `backend/.env`:
```
GEMINI_API_KEY=your_actual_api_key_here
```

### 3. Run

```bash
cd backend
python main.py
```

Open **http://localhost:8000** in your browser.

---

## 📁 Project Structure

```
├── backend/
│   ├── main.py              # FastAPI server
│   ├── config.py             # Configuration
│   ├── services/
│   │   ├── wikipedia_api.py  # Wikipedia fetcher + cache
│   │   ├── chunker.py        # Text chunking
│   │   ├── embeddings.py     # Gemini embeddings
│   │   ├── vector_store.py   # ChromaDB operations
│   │   ├── retriever.py      # Semantic retrieval + fallback
│   │   ├── generator.py      # LLM answer generation
│   │   └── session.py        # Conversation memory
│   └── models/
│       └── schemas.py        # API schemas
│
├── frontend/
│   ├── index.html            # Chat interface
│   ├── css/styles.css        # Design system
│   └── js/                   # Application modules
│       ├── app.js, chat.js, sources.js,
│       ├── stream.js, theme.js, api.js
│
└── README.md
```

---

## 🔌 API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/query` | Main RAG query (SSE streaming) |
| `GET` | `/api/suggest?prefix=` | Wikipedia autocomplete |
| `GET` | `/api/health` | System health check |
| `GET` | `/api/sources/{chunk_id}` | Get source chunk details |
| `POST` | `/api/feedback` | Submit answer feedback |

---

## 🛠️ Tech Stack

| Component | Technology |
|-----------|-----------|
| Backend | Python, FastAPI, Uvicorn |
| LLM | Google Gemini 2.0 Flash |
| Embeddings | Gemini Embedding 001 |
| Vector DB | ChromaDB (local, persistent) |
| Frontend | Vanilla HTML/CSS/JS |
| Styling | Custom CSS with glassmorphism |
| Streaming | Server-Sent Events (SSE) |

---

## 📜 License

MIT License — Feel free to use and modify.
