import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import Database from 'better-sqlite3'
import { Hono } from 'hono'

type Note = {
  id: number
  body: string
  created_at: string
}

type Message = {
  role: string
  content: string
}

type Chat = {
  id: number
  title: string
  messages: string
  created_at: string
}

const app = new Hono()
const db = new Database('data/app.db')

// Create notes table
db.exec(`
  CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`)

// Create chats table
db.exec(`
  CREATE TABLE IF NOT EXISTS chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    messages TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`)
// Create users table
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`)
app.get('/health', (c) => c.json({ ok: true }))

// Get all notes
app.get('/api/notes', (c) => {
  const rows = db.prepare(
    'SELECT id, body, created_at FROM notes ORDER BY id DESC'
  ).all() as Note[]

  return c.json({ notes: rows })
})

// Add a note
app.post('/api/notes', async (c) => {
  const body = await c.req.json<{ body?: string }>()

  if (!body.body || body.body.trim().length === 0) {
    return c.json({ error: 'Note body is required' }, 400)
  }

  const result = db.prepare(
    'INSERT INTO notes (body) VALUES (?)'
  ).run(body.body.trim())

  return c.json({ id: result.lastInsertRowid }, 201)
})

// Ollama settings
const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://ollama:11434"
const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? "gemma3:270m"

// Check if Ollama is running
app.get('/api/ollama-status', async (c) => {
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
    return c.json({
      ok: false,
      error: 'Ollama is unavailable'
    }, 503)
  }
})

// Get all saved chats
app.get('/api/chats', (c) => {
  const chats = db.prepare(
    'SELECT id, title, created_at FROM chats ORDER BY id DESC'
  ).all()

  return c.json({ chats: chats })
})

// Get a saved chat by ID
app.get('/api/chats/:id', (c) => {
  const id = Number(c.req.param('id'))

  const chat = db.prepare(
    'SELECT * FROM chats WHERE id = ?'
  ).get(id) as Chat | undefined

  if (!chat) {
    return c.json({ error: 'Chat not found' }, 404)
  }

  return c.json({
    id: chat.id,
    title: chat.title,
    messages: JSON.parse(chat.messages)
  })
})

// Send a message and save the conversation
app.post('/api/chat', async (c) => {
  let body

  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400)
  }

  if (!body || typeof body.content !== 'string' ||
      body.content.trim() === '') {
    return c.json({ error: 'Message is required' }, 400)
  }

  try {
    const content = body.content.trim()
    let chatId = body.chatId
    let messages: Message[] = []

    // Load previous messages if chat already exists
    if (chatId != null) {
      if (!Number.isInteger(chatId) || chatId < 1) {
        return c.json({ error: 'Invalid chat ID' }, 400)
      }

      const chat = db.prepare(
        'SELECT * FROM chats WHERE id = ?'
      ).get(chatId) as Chat | undefined

      if (!chat) {
        return c.json({ error: 'Chat not found' }, 404)
      }

      messages = JSON.parse(chat.messages)
    }

    // Add the new user message
    messages.push({
      role: 'user',
      content: content
    })

    // Send conversation to Ollama
    const response = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages: messages,
        stream: false
      }),
      signal: AbortSignal.timeout(120000)
    })

    if (!response.ok) {
      return c.json({ error: 'Ollama request failed' }, 502)
    }

    const data = await response.json()
    const reply = data.message?.content?.trim()

    if (data.error || !reply) {
      return c.json({ error: 'Empty or invalid reply from Ollama' }, 502)
    }

    // Add the assistant reply
    messages.push({
      role: 'assistant',
      content: reply
    })

    // Save a new chat
    if (chatId == null) {
      const result = db.prepare(
        'INSERT INTO chats (title, messages) VALUES (?, ?)'
      ).run(content.slice(0, 50), JSON.stringify(messages))

      chatId = Number(result.lastInsertRowid)
    } else {
      // Update an existing chat
      db.prepare(
        'UPDATE chats SET messages = ? WHERE id = ?'
      ).run(JSON.stringify(messages), chatId)
    }

    // Return the reply and chat ID
    return c.json({
      chatId: chatId,
      reply: reply,
      messages: messages,
      source: 'ollama',
      model: OLLAMA_MODEL
    })

  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      return c.json({ error: 'Ollama request timed out' }, 504)
    }

    return c.json({ error: 'Unable to process chat request' }, 500)
  }
})
// Display the login page
app.get('/login', serveStatic({ path: './public/login.html' }))

// Receive login credentials
app.post('/api/login', async (c) => {
  try {
    const body = await c.req.json()

    // Validate email and password
    if (!body || typeof body.email !== 'string' ||
        typeof body.password !== 'string' ||
        !body.email.includes('@') ||
        body.password.trim() === '') {
      return c.json({
        ok: false,
        message: 'Email and password are required'
      }, 400)
    }

    // Send acknowledgment
    return c.json({
      ok: true,
      message: 'credentials received',
      received: {
        email: body.email
      }
    })

  } catch {
    return c.json({
      ok: false,
      message: 'Invalid request'
    }, 400)
  }
})

app.use('/*', serveStatic({ root: './public' }))

serve({ fetch: app.fetch, port: 3000 })
console.log('ISIT 300 baseline running on http://localhost:3000')