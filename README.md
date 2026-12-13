# Ollama Chat - Week 12

## Project Description

This project is a simple AI chat application using Hono,
Ollama, SQLite, HTML, CSS, and JavaScript.

Users can start new conversations, save messages,
and resume previous conversations.

## Features

- Styled chat interface
- User and assistant message bubbles
- Waiting animation
- Disabled submit button while waiting
- SQLite conversation storage
- Saved chat list
- Resume previous conversations
- Error and timeout handling

## How to Run

Start the Docker containers:

docker compose -f compose.yml -f compose.ollama.yml up --build -d

Download the AI model if needed:

docker compose -f compose.yml -f compose.ollama.yml exec ollama ollama pull gemma3:270m

Open the chat page:

http://localhost:3000/chat.html

## API Routes

- GET /api/ollama-status - Check Ollama status
- GET /api/chats - Get all saved chats
- GET /api/chats/:id - Load a conversation
- POST /api/chat - Send and save messages

## How It Works

The browser sends the chat ID and new message to Hono.
Hono loads previous messages from SQLite and sends them
to Ollama.

When Ollama responds, Hono saves the updated conversation
in SQLite and returns the messages to the browser.

## Privacy

Do not enter passwords or sensitive information.
Conversations are stored in the local SQLite database.

This application is intended for local, single-user use.