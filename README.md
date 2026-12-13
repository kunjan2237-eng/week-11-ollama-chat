# Week 11 - Ollama Chat

This project adds a simple AI chat page to the ISIT 300 baseline. It uses Hono, Docker Compose, Caddy and Ollama with the `gemma3:270m` model. The existing SQLite notes API is separate from the chat.

## Setup

Make sure Docker Desktop is running. From the project folder, run:

```powershell
docker compose -f compose.yml -f compose.ollama.yml up --build -d
docker compose -f compose.yml -f compose.ollama.yml exec ollama ollama pull gemma3:270m
```

The Ollama Compose extension adds the AI service and a named volume to store the model. The Hono app connects to `http://ollama:11434` through the Docker network. No external AI API key is required.

Open http://localhost:3000/chat.html in a browser.

## API routes

- `GET /api/ollama-status`: checks the Ollama service and lists available models.
- `POST /api/chat`: validates chat messages and sends them to Ollama with `stream: false`.

The chat request contains a `messages` array with a role and content for each message. Hono returns a JSON object with `reply`, `source` and `model`, or an error response.

## Testing

Check Ollama status:

```powershell
curl.exe -s http://localhost:3000/api/ollama-status
```

Send a test message in PowerShell:

```powershell
Invoke-RestMethod -Uri http://localhost:3000/api/chat -Method Post -ContentType "application/json" -Body '{"messages":[{"role":"user","content":"Say hello in one sentence."}]}'
```

Expected: a reply from `gemma3:270m`. The exact reply may vary.

The same test in Bash:

```bash
curl -s http://localhost:3000/api/chat -H 'Content-Type: application/json' -d '{"messages":[{"role":"user","content":"Say hello in one sentence."}]}'
```

Test validation by sending an empty request:

```powershell
Invoke-RestMethod -Uri http://localhost:3000/api/chat -Method Post -ContentType "application/json" -Body '{}'
```

Expected: HTTP 400 and a message saying messages are required.

To test the browser error state, stop the Ollama service, send a chat message, and check that an error appears. Restart Ollama afterward.

```powershell
docker compose -f compose.yml -f compose.ollama.yml stop ollama
# Test the error in the browser before running the next command.
docker compose -f compose.yml -f compose.ollama.yml start ollama
```

## Architecture

Open [chat-architecture.drawio](chat-architecture.drawio) in diagrams.net to see the flow of requests and responses.

The browser sends messages to Hono using `fetch('/api/chat')`. Hono validates the request, calls Ollama and sends the assistant reply back to the browser. Caddy can act as the reverse proxy; local tests can also use port 3000 directly. The browser does not call Ollama directly.

## Privacy and future work

Do not enter passwords or private information into the chat. AI responses can be incorrect. The conversation history is held in the browser for the current page session, not stored in the notes database.

Waiting indicators, disabling the Send button during a request, timeout handling, retry and conversation reset are future improvements. For now, send one message at a time.
