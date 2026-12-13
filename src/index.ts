import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import Database from 'better-sqlite3'
import { Hono } from 'hono'

type Note = {
  id: number
  body: string
  created_at: string
}

const app = new Hono()
const db = new Database('data/app.db')

db.exec(`
  CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`)

app.get('/health', (c) => c.json({ ok: true }))

app.get('/api/notes', (c) => {
  const rows = db.prepare('SELECT id, body, created_at FROM notes ORDER BY id DESC').all() as Note[]
  return c.json({ notes: rows })
})

app.post('/api/notes', async (c) => {
  const body = await c.req.json<{ body?: string }>()
  if (!body.body || body.body.trim().length === 0) {
    return c.json({ error: 'Note body is required' }, 400)
  }
  const result = db.prepare('INSERT INTO notes (body) VALUES (?)').run(body.body.trim())
  return c.json({ id: result.lastInsertRowid }, 201)
})
// Ollama settings
const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://ollama:11434"
const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? "gemma3:270m"

// Check if Ollama is running
app.get("/api/ollama-status", async (c) => {
  try {
    const response = await fetch(`${OLLAMA_URL}/api/tags`)

    if (!response.ok) {
      return c.json({ ok: false }, 502)
    }

    const data = await response.json()

    return c.json({
      ok: true,
      models: data.models
    })
  } catch {
    return c.json({ ok: false, error: "Ollama is unavailable" }, 503)
  }
})

// Send messages to Ollama
app.post("/api/chat", async (c) => {
  try {
    const body = await c.req.json()

    // Validate messages
    if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
      return c.json({ error: "Messages are required" }, 400)
    }

    for (const message of body.messages) {
      if (!message ||
          !["user", "assistant", "system"].includes(message.role) ||
          typeof message.content !== "string" ||
          message.content.trim() === "") {
        return c.json({ error: "Invalid message" }, 400)
      }
    }

    // Send request to Ollama
    const response = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages: body.messages,
        stream: false
      })
    })

    // Check for errors
    if (!response.ok) {
      return c.json({ error: "Ollama request failed" }, 502)
    }

    const data = await response.json()
    const reply = data.message?.content?.trim()

    if (data.error || !reply) {
      return c.json({ error: data.error || "Empty reply from Ollama" }, 502)
    }

    // Return the AI reply
    return c.json({
      reply: reply,
      source: "ollama",
      model: OLLAMA_MODEL
    })
  } catch {
    return c.json({ error: "Unable to process chat request" }, 500)
  }
})

app.use('/*', serveStatic({ root: './public' }))

serve({ fetch: app.fetch, port: 3000 })
console.log('ISIT 300 baseline running on http://localhost:3000')
