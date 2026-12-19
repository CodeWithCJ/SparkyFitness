# Quick start

A short path with no choices: install SparkyFitness, open it, and log your first day. When it runs, you can pick another way to install it from the Install menu.

## Requirements

- Docker with Compose v2. [Docker Desktop](https://www.docker.com/products/docker-desktop) includes both.
- Port `3004` free on the machine.

## Set up the server

### Step 1 - Download the compose file

```bash
mkdir sparkyfitness && cd sparkyfitness
curl -L -o docker-compose.yml https://raw.githubusercontent.com/CodeWithCJ/SparkyFitness/main/docker/docker-compose.prod.yml
```

### Step 2 - Create the `.env` file

```bash
curl -L -o .env https://raw.githubusercontent.com/CodeWithCJ/SparkyFitness/main/docker/.env.simple.example
```

Open `.env` and set these four values. The server refuses to start while a placeholder is left in place.

| Value | What to put |
| --- | --- |
| `SPARKY_FITNESS_DB_PASSWORD` | Any strong password |
| `SPARKY_FITNESS_API_ENCRYPTION_KEY` | The output of `openssl rand -hex 32` |
| `BETTER_AUTH_SECRET` | The output of `openssl rand -base64 32` |
| `SPARKY_FITNESS_FRONTEND_URL` | The address you will open, for example `http://localhost:3004` |

::: tip Faster
The [.env generator](/install/env-generator) fills all four in your browser and gives you the file.
:::

### Step 3 - Start the containers

```bash
docker compose pull && docker compose up -d
```

## Open the app

Go to `http://localhost:3004` and create the first account. That account is the admin, and it can add other people later.

## Log your first day

1. Open **Goals** and set your calorie and macro targets.
2. Open **Diary**, then **Breakfast**, and add a food.
3. Add a drink on the **Water Intake** card.
4. Open **Check-In** and log your weight.
5. Open **Reports** to see the day in charts.

## Where to go from here

- Install another way: [Docker Compose](/install/docker-compose), [Synology](/install/synology), [Proxmox](/install/proxmox), [Kubernetes](/install/kubernetes).
- Connect a watch or ring: [External Providers](/features/settings/external-providers).
- Log food from a photo: [AI Nutrition Assistant](/features/ai-assistant).
- Use the phone app: [Mobile App](/mobile-app/mobile-app).
- Let an AI assistant read your data: [MCP Server](/features/mcp-server).
