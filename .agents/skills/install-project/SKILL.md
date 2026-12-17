---
name: install-project
description: Install or start the pi-漫剧 project with its Docker Compose setup. Use when the user asks to install, set up, run, restart, update, stop, or check this project's local installation.
---

# Install pi-漫剧

Use the repository's Docker Compose installer for a user installation. Do not substitute the source-development setup unless the user asks to develop the project.

## Procedure

1. Locate the project root and read the Docker installation section of `README.md`.
2. Check the platform and verify that Docker Compose v2 is installed and the Docker engine is running. Do not install Docker or change system settings; report the missing prerequisite and the official Docker Desktop / Engine setup page when unavailable.
3. Run `tools/install.sh` on macOS/Linux or `tools/install.ps1` in Windows PowerShell from the project root. The script creates a local encryption key only on first install, builds the image, and starts the service. For a port conflict, rerun with `HOST_PORT=<port>`; keep the published host address loopback-only.
4. From the project root, check `docker compose --project-directory . -f config/docker/compose.yaml ps`, then request `http://127.0.0.1:<host-port>/health` and `/`. Use a bounded health check and report the actual state. A successful image build alone does not mean the service is running.
5. Report the URL, install state, and any missing capabilities. The Docker image includes the Node host and Studio workflows; Pi CLI/SDK is not included.

## Data and recovery

- Project data is stored in `data/`; the encryption key is `.secrets/master.key`. Keep both together when backing up or moving an installation, and do not print or include the key in logs or messages.
- Stop with `tools/stop.sh` or `tools/stop.ps1`. Stop preserves the data and key.
- If encrypted credentials exist and the master key is missing, stop and ask the user to restore the original key from backup. Never generate a replacement key over existing encrypted credentials or remove project data.
- For an update, rerun the installer, or from the project root use `docker compose --project-directory . -f config/docker/compose.yaml up --build -d`; retain the data, log and key mounts.
