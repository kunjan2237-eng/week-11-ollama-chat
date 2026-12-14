import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import Database from 'better-sqlite3'
import { Hono } from 'hono'
import bcrypt from 'bcrypt'
import { randomBytes, createHash } from 'node:crypto'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import type { Context } from 'hono'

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

type User = {
  id: number
  email: string
  password_hash: string
}

const app = new Hono()
const db = new Database('data/app.db')

// Create users table
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`)

// Create notes table
db.exec(`
  CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    user_id INTEGER REFERENCES users(id)
  )
`)

// Create chats table
db.exec(`
  CREATE TABLE IF NOT EXISTS chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    messages TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    user_id INTEGER REFERENCES users(id)
  )
`)

// Create sessions table
db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`)

// Add user_id to existing notes table
const noteColumns = db.prepare(
  'PRAGMA table_info(notes)'
).all() as { name: string }[]

if (!noteColumns.some(column => column.name === 'user_id')) {
  db.exec('ALTER TABLE notes ADD COLUMN user_id INTEGER REFERENCES users(id)')
}

// Add user_id to existing chats table
const chatColumns = db.prepare(
  'PRAGMA table_info(chats)'
).all() as { name: string }[]

if (!chatColumns.some(column => column.name === 'user_id')) {
  db.exec('ALTER TABLE chats ADD COLUMN user_id INTEGER REFERENCES users(id)')
}

// Application settings
const OLLAMA_URL = process.env.OLLAMA_URL ?? 'http://ollama:11434'
const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? 'gemma3:270m'
const SESSION_TIME = 60 * 60 * 24
const SECURE_COOKIE = process.env.SESSION_SECURE === 'true'

// Hash session token
function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

// Check the current session
function getSessionUser(c: Context) {
  const token = getCookie(c, 'session')

  if (!token) {
    return undefined
  }

  return db.prepare(`
    SELECT users.id, users.email
    FROM sessions
    JOIN users ON sessions.user_id = users.id
    WHERE sessions.token = ?
    AND sessions.expires_at > ?
  `).get(hashToken(token), Date.now()) as {
    id: number
    email: string
  } | undefined
}

// Return the same error for protected routes
function unauthenticated(c: Context) {
  return c.json({
    error: 'unauthenticated',
    message: 'Please log in first'
  }, 401)
}

// Health check
app.get('/health', (c) => c.json({ ok: true }))

// Register a new account
app.post('/api/register', async (c) => {
  const body = await c.req.json().catch(() => null)

  if (!body ||
      typeof body.email !== 'string' ||
      typeof body.password !== 'string') {
    return c.json({
      error: 'Email and password are required'
    }, 400)
  }

  const email = body.email.trim().toLowerCase()
  const password = body.password

  if (!email.includes('@') ||
      password.length < 8 ||
      Buffer.byteLength(password, 'utf8') > 72) {
    return c.json({
      error: 'Enter a valid email and password of 8 characters or more, up to 72 bytes'
    }, 400)
  }

  // Hash password using bcrypt
  const passwordHash = await bcrypt.hash(password, 10)

  const result = db.prepare(`
    INSERT OR IGNORE INTO users (email, password_hash)
    VALUES (?, ?)
  `).run(email, passwordHash)

  if (result.changes === 0) {
    return c.json({
      error: 'Email already exists'
    }, 409)
  }

  return c.json({
    ok: true,
    message: 'Account created successfully'
  }, 201)
})

// Login an existing user
app.post('/api/login', async (c) => {
  const body = await c.req.json().catch(() => null)

  if (!body ||
      typeof body.email !== 'string' ||
      typeof body.password !== 'string' ||
      Buffer.byteLength(body.password, 'utf8') > 72) {
    return c.json({
      error: 'Invalid credentials'
    }, 400)
  }

  const email = body.email.trim().toLowerCase()

  const user = db.prepare(
    'SELECT * FROM users WHERE email = ?'
  ).get(email) as User | undefined

  // Verify the password
  if (!user || !(await bcrypt.compare(body.password, user.password_hash))) {
    return c.json({
      error: 'Invalid email or password'
    }, 401)
  }

  // Remove old session
  const oldToken = getCookie(c, 'session')

  if (oldToken) {
    db.prepare(
      'DELETE FROM sessions WHERE token = ?'
    ).run(hashToken(oldToken))
  }

  // Create a session token
  const token = randomBytes(32).toString('hex')
  const expires = Date.now() + SESSION_TIME * 1000

  db.prepare(`
    INSERT INTO sessions (token, user_id, expires_at)
    VALUES (?, ?, ?)
  `).run(hashToken(token), user.id, expires)

  // Set the httpOnly cookie
  setCookie(c, 'session', token, {
    httpOnly: true,
    secure: SECURE_COOKIE,
    sameSite: 'Strict',
    path: '/',
    maxAge: SESSION_TIME
  })

  return c.json({
    ok: true,
    message: 'Login successful'
  })
})

// Check current user
app.get('/api/me', (c) => {
  const user = getSessionUser(c)

  if (!user) {
    return unauthenticated(c)
  }

  return c.json({ user: user })
})

// Logout
app.post('/api/logout', (c) => {
  const token = getCookie(c, 'session')

  if (token) {
    db.prepare(
      'DELETE FROM sessions WHERE token = ?'
    ).run(hashToken(token))
  }

  deleteCookie(c, 'session', {
    path: '/',
    secure: SECURE_COOKIE,
    httpOnly: true,
    sameSite: 'Strict'
  })

  return c.json({
    ok: true,
    message: 'Logout successful'
  })
})

// Get notes for logged-in user
app.get('/api/notes', (c) => {
  const user = getSessionUser(c)

  if (!user) {
    return unauthenticated(c)
  }

  const rows = db.prepare(`
    SELECT id, body, created_at
    FROM notes
    WHERE user_id = ?
    ORDER BY created_at DESC, id DESC
  `).all(user.id) as Note[]

  return c.json({ notes: rows })
})

// Add a note
app.post('/api/notes', async (c) => {
  const user = getSessionUser(c)

  if (!user) {
    return unauthenticated(c)
  }

  const body = await c.req.json().catch(() => null)

  if (!body ||
      typeof body.body !== 'string' ||
      body.body.trim() === '') {
    return c.json({
      error: 'Note body is required'
    }, 400)
  }

  const result = db.prepare(`
    INSERT INTO notes (body, user_id)
    VALUES (?, ?)
  `).run(body.body.trim(), user.id)

  return c.json({
    id: Number(result.lastInsertRowid)
  }, 201)
})

// Delete a note
app.delete('/api/notes/:id', (c) => {
  const user = getSessionUser(c)

  if (!user) {
    return unauthenticated(c)
  }

  const id = Number(c.req.param('id'))

  const result = db.prepare(`
    DELETE FROM notes
    WHERE id = ? AND user_id = ?
  `).run(id, user.id)

  if (result.changes === 0) {
    return c.json({
      error: 'Note not found'
    }, 404)
  }

  return c.json({ ok: true })
})

// Check Ollama status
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

// Get all chats for logged-in user
app.get('/api/chats', (c) => {
  const user = getSessionUser(c)

  if (!user) {
    return unauthenticated(c)
  }

  const chats = db.prepare(`
    SELECT id, title, created_at
    FROM chats
    WHERE user_id = ?
    ORDER BY id DESC
  `).all(user.id)

  return c.json({ chats: chats })
})

// Create a new chat
app.post('/api/chats', (c) => {
  const user = getSessionUser(c)

  if (!user) {
    return unauthenticated(c)
  }

  const result = db.prepare(`
    INSERT INTO chats (title, messages, user_id)
    VALUES (?, ?, ?)
  `).run('New Chat', '[]', user.id)

  return c.json({
    id: Number(result.lastInsertRowid),
    title: 'New Chat',
    messages: []
  }, 201)
})

// Load a saved chat
app.get('/api/chats/:id', (c) => {
  const user = getSessionUser(c)

  if (!user) {
    return unauthenticated(c)
  }

  const id = Number(c.req.param('id'))

  const chat = db.prepare(`
    SELECT * FROM chats
    WHERE id = ? AND user_id = ?
  `).get(id, user.id) as Chat | undefined

  if (!chat) {
    return c.json({
      error: 'Chat not found'
    }, 404)
  }

  return c.json({
    id: chat.id,
    title: chat.title,
    messages: JSON.parse(chat.messages)
  })
})

// Send message and save conversation
app.post('/api/chat', async (c) => {
  const user = getSessionUser(c)

  if (!user) {
    return unauthenticated(c)
  }

  const body = await c.req.json().catch(() => null)

  if (!body ||
      typeof body.content !== 'string' ||
      body.content.trim() === '') {
    return c.json({
      error: 'Message is required'
    }, 400)
  }

  try {
    const content = body.content.trim()
    let chatId = body.chatId
    let messages: Message[] = []
    let oldChat: Chat | undefined

    // Load existing conversation
    if (chatId != null) {
      if (!Number.isInteger(chatId) || chatId < 1) {
        return c.json({
          error: 'Invalid chat ID'
        }, 400)
      }

      oldChat = db.prepare(`
        SELECT * FROM chats
        WHERE id = ? AND user_id = ?
      `).get(chatId, user.id) as Chat | undefined

      if (!oldChat) {
        return c.json({
          error: 'Chat not found'
        }, 404)
      }

      messages = JSON.parse(oldChat.messages)
    }

    // Add user message
    messages.push({
      role: 'user',
      content: content
    })

    // Send request to Ollama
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
      return c.json({
        error: 'Ollama request failed'
      }, 502)
    }

    const data = await response.json()
    const reply = data.message?.content?.trim()

    if (data.error || !reply) {
      return c.json({
        error: 'Empty or invalid reply from Ollama'
      }, 502)
    }

    // Add assistant reply
    messages.push({
      role: 'assistant',
      content: reply
    })

    // Check session again before saving
    if (!getSessionUser(c)) {
      return unauthenticated(c)
    }

    // Save new conversation
    if (!oldChat) {
      const result = db.prepare(`
        INSERT INTO chats (title, messages, user_id)
        VALUES (?, ?, ?)
      `).run(
        content.slice(0, 50),
        JSON.stringify(messages),
        user.id
      )

      chatId = Number(result.lastInsertRowid)
    } else {
      // Update existing conversation
      const title = oldChat.messages === '[]'
        ? content.slice(0, 50)
        : oldChat.title

      const result = db.prepare(`
        UPDATE chats
        SET messages = ?, title = ?
        WHERE id = ? AND user_id = ? AND messages = ?
      `).run(
        JSON.stringify(messages),
        title,
        chatId,
        user.id,
        oldChat.messages
      )

      if (result.changes === 0) {
        return c.json({
          error: 'Chat changed. Please reload and try again'
        }, 409)
      }
    }

    return c.json({
      chatId: chatId,
      reply: reply,
      messages: messages,
      source: 'ollama',
      model: OLLAMA_MODEL
    })

  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      return c.json({
        error: 'Ollama request timed out'
      }, 504)
    }

    return c.json({
      error: 'Unable to process chat request'
    }, 500)
  }
})

app.use('/*', serveStatic({ root: './public' }))

serve({ fetch: app.fetch, port: 3000 })
console.log('ISIT 300 baseline running on http://localhost:3000')