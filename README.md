# GPU Dashboard

Centralized NVIDIA GPU cluster monitoring built on **Beszel** (a fork with GPU process attribution) and **nvitop-exporter**.

The dashboard is designed for shared GPU servers where `nvidia-smi` alone is not enough. Besides GPU utilization, VRAM, temperature, and power, it can answer:

> **Which user, process, Docker container, or Kubernetes pod is using this GPU?**

This repository contains the Beszel fork, GPU exporters, Docker Compose files, and operational commands used by the current cluster.

## Features

- Multi-node NVIDIA GPU monitoring from one web dashboard
- GPU utilization, VRAM, temperature, power, and per-process metrics
- PID → Linux user attribution
- PID → Docker container attribution
- PID → Kubernetes / CRI container and pod attribution
- **GPU Status by Server**: one slim card per GPU, so free GPUs and their free VRAM are visible at a glance
- Per-GPU process drill-down in the Beszel UI (PID, user, container, the container's published ports, VRAM, utilization)
- SMART disk monitoring through the Beszel agent
- Optional Slack live GPU dashboard
- Docker Compose based deployment with published GHCR images

## GPU Status by Server

![GPU Status by Server](docs/images/gpu-status-dark.png#gh-dark-mode-only)
![GPU Status by Server](docs/images/gpu-status-light.png#gh-light-mode-only)

The home page lists every server with one card per GPU, aligned in columns so cards can be compared at a glance:

- **State** (dot and word): *in use* (utilization >= 5% in the last 2 minutes), *held* (idle but processes or memory are allocated, e.g. a model server waiting for requests), *idle* (free), *offline* (system down or no sample for 3 minutes).
- **Free VRAM** next to the state, in GB. Cards differ in size (24 GB RTX 3090 / 4090, ~122 GB GB10), so the amount left decides whether a job fits. Server rows show the largest free VRAM of a single GPU.
- **Memory** and **Utilization** bars. Memory turns amber from 70% and red from 90%; utilization from 50% and 85%.
- **Temperature** (green below 60 °C, amber below 80 °C, red above), **fan speed** (%) and **power** next to its limit (`280W / 450W`; amber from 90% of the limit, red at or above it). The agent reads fan speed and power limit with `nvidia-smi` (or NVML) (agents newer than v2.10.1). A card that reports none of them (no fan, datacenter cards, `[N/A]`) simply shows no fan or limit; a fan at 0% (zero-fan mode) is shown as 0%. Hosts still on an older agent show power without a limit and no fan.
- Click a card to open the GPU's process list (PID, user, container, ports, VRAM, utilization).

## Current deployment

| Role | Host |
| --- | --- |
| Beszel Hub | `wingene-76` / `192.168.1.76:13000` |
| GPU nodes | `wingene-76` … `wingene-80` |
| Beszel Agent | `:45876` on every monitored node |
| nvitop-exporter | `:5051` on every monitored node |
| gpu-process-exporter | `:5052`, only for agents older than v2.10.0 (see [GPU process attribution](#gpu-process-attribution)) |

The current inventory is in [`inventory/servers.yaml`](inventory/servers.yaml).

---

# Command cheat sheet

These are the commands you will use most often.

## Update the repository

```bash
cd ~/GPU-Dashboard
git pull --ff-only origin main
```

If the repo is not cloned yet:

```bash
git clone https://github.com/richard880502/GPU-Dashboard.git
cd GPU-Dashboard
```

## Check the current stack

On the hub:

```bash
cd ~/GPU-Dashboard/deploy/standalone

docker compose -f beszel-hub-compose.yml ps
docker logs --tail 100 beszel
curl -sS http://127.0.0.1:13000 >/dev/null && echo "Beszel hub OK"
```

On a monitored GPU node:

```bash
cd ~/GPU-Dashboard/deploy/standalone

docker compose \
  --env-file .env.node \
  -f monitored-node-compose.yml \
  ps

docker logs --tail 100 beszel-agent
docker logs --tail 100 nvitop-exporter
docker logs --tail 100 gpu-process-exporter

curl -fsS http://127.0.0.1:5051/metrics >/dev/null && echo "nvitop-exporter OK"
curl -fsS http://127.0.0.1:5052/metrics >/dev/null && echo "gpu-process-exporter OK"
```

GPU sanity check:

```bash
nvidia-smi
docker exec beszel-agent nvidia-smi
```

## Restart services

Hub:

```bash
cd ~/GPU-Dashboard/deploy/standalone
docker compose -f beszel-hub-compose.yml restart
```

Monitored node:

```bash
cd ~/GPU-Dashboard/deploy/standalone

docker compose \
  --env-file .env.node \
  -f monitored-node-compose.yml \
  restart
```

Slack monitor:

```bash
cd ~/GPU-Dashboard/deploy/standalone
docker compose -f slack-monitor-compose.yml restart
```

## Pull the versions pinned by the compose files and recreate

Hub:

```bash
cd ~/GPU-Dashboard
git pull --ff-only origin main
cd deploy/standalone

docker compose -f beszel-hub-compose.yml pull
docker compose -f beszel-hub-compose.yml up -d
```

Monitored node (recommended `.env.node` workflow):

```bash
cd ~/GPU-Dashboard
git pull --ff-only origin main
cd deploy/standalone

docker compose \
  --env-file .env.node \
  -f monitored-node-compose.yml \
  pull

docker compose \
  --env-file .env.node \
  -f monitored-node-compose.yml \
  up -d
```

If the node was started with inline variables instead, repeat those variables when running `up`, `down`, `pull`, or other Compose commands.

To inspect the environment of an already-running agent:

```bash
docker inspect beszel-agent \
  --format '{{range .Config.Env}}{{println .}}{{end}}'
```

Agent started with plain `docker run` (wingene-76..80): use
[`deploy/standalone/upgrade-agent.py`](deploy/standalone/upgrade-agent.py). It
recreates the container on the new image with the settings it already has,
adds the CPU power (RAPL) mount on x86 hosts, and switches back to the old
container if the new one does not stay up. Print the command first, then run it:

```bash
IMG=ghcr.io/richard880502/gpu-dashboard/beszel-agent-nvidia:v2.13.0
ssh 192.168.1.77 "python3 - $IMG" < deploy/standalone/upgrade-agent.py        # dry run
ssh 192.168.1.77 "python3 - $IMG --run" < deploy/standalone/upgrade-agent.py  # upgrade
ssh 192.168.1.77 docker rm beszel-agent-old   # once the system is up in the hub again
```

Add `--smart /dev/nvme0,/dev/nvme1` (see `lsblk -d`) if the agent has no disks
mapped yet; the SMART page stays stale without them.

**CPU power without powercap (agent v2.10.1+).** A CPU newer than the host
kernel's RAPL driver has no `/sys/devices/virtual/powercap` (e.g. Xeon 6 on
RHEL 9.2; `dmesg` says `intel_rapl_common: driver does not support CPU family 6
model 173`), and Docker then fails to create the powercap mount. The counter
itself still works: the agent reads it from the `msr` module, once per CPU
socket, and sums the sockets. Remove the powercap mount and instead:

```bash
sudo modprobe msr && echo msr | sudo tee /etc/modules-load.d/msr.conf   # host, once
```

then add `- /dev/cpu:/dev/cpu` under `devices:` of the agent (it already has
`SYS_RAWIO`). The agent log shows `CPU power from MSR` when it works; a host
where powercap exists keeps using it.

**CPU power on ARM (DGX Spark / GB10).** There is no powercap and no MSR on
these hosts, and `nvidia-smi` only reports the GPU. Install the third-party
`spark_hwmon` kernel module described in
[Third-party components](#third-party-components) and the agent reads the CPU
core energy counters from hwmon by itself (log line `CPU power from hwmon
spbm`); leave the powercap mount out.

---

# Fresh deployment

The recommended layout is:

```text
                    ┌────────────────────────────┐
                    │         Beszel Hub         │
                    │      Web UI :13000         │
                    └─────────────┬──────────────┘
                                  │
                 ┌────────────────┼────────────────┐
                 │                │                │
                 ▼                ▼                ▼
            GPU Node 1       GPU Node 2       GPU Node N
            ──────────       ──────────       ──────────
            Beszel Agent     Beszel Agent     Beszel Agent
            nvitop exporter  nvitop exporter  nvitop exporter
            process exporter process exporter process exporter
```

For a new node, prefer [`deploy/standalone/monitored-node-compose.yml`](deploy/standalone/monitored-node-compose.yml). It starts all three node-side services together.

## 0. Prerequisites

Each GPU node should have:

- Linux
- NVIDIA driver
- Docker Engine
- Docker Compose plugin
- NVIDIA Container Toolkit

Quick check:

```bash
nvidia-smi
docker --version
docker compose version
docker run --rm --gpus all nvidia/cuda:12.8.0-base-ubuntu24.04 nvidia-smi
```

Clone the project:

```bash
git clone https://github.com/richard880502/GPU-Dashboard.git
cd GPU-Dashboard
```

## 1. Start the Beszel Hub

Run this once on the monitoring server.

For the current deployment, the hub is `wingene-76` (`192.168.1.76`).

```bash
cd ~/GPU-Dashboard
git pull --ff-only origin main
cd deploy/standalone

cp -n .env.example .env
```

Edit `.env` and set at least:

```dotenv
USER_PASSWORD=replace-with-a-real-password
```

The compose file's `volumes:` line hardcodes where PocketBase/Beszel's data
lives on the host's disk. On the current hub (`wingene-76`) that's:

```text
/tmp2/richard/beszel-hub-data
```

This is just wherever local disk happened to be available on that specific
host, not a required or special path — the only actual requirement is
**local disk, not the NFS-shared home directory**: SQLite relies on file
locking that NFS's advisory-lock semantics don't reliably guarantee, which
was a real, hard-to-diagnose source of a multi-system silent-stall incident
(see `deploy/standalone/beszel-hub-compose.yml`'s own comments). Deploying
a fresh hub on a different host means picking your own local-disk path
there and editing that `volumes:` line in the compose file to match —
copying `/tmp2/richard/beszel-hub-data` literally onto a machine where that
path doesn't exist (or isn't local disk) will not do the right thing.

Whatever path you land on, create it before the first start:

```bash
mkdir -p /path/to/local-disk/beszel-hub-data
chmod 777 /path/to/local-disk/beszel-hub-data
```

Then start the hub:

```bash
docker compose -f beszel-hub-compose.yml pull
docker compose -f beszel-hub-compose.yml up -d
```

Verify:

```bash
docker compose -f beszel-hub-compose.yml ps
docker logs --tail 100 beszel
curl -sS http://127.0.0.1:13000 | head
```

Open:

```text
http://192.168.1.76:13000
```

### Using a different hub host

The compose defaults are for the current `wingene` cluster. For another cluster, override `APP_URL` and `ACCOUNT_EMAIL`, and change the host-side data path in `beszel-hub-compose.yml`.

Example:

```bash
APP_URL=http://10.0.0.10:13000 \
ACCOUNT_EMAIL=gpu@internal.local \
USER_PASSWORD='replace-with-a-real-password' \
docker compose -f beszel-hub-compose.yml up -d
```

## 2. Get the Hub SSH public key

Every Beszel agent needs the hub's public key.

The easiest method is to open **Add System** in the Beszel UI and copy the key.

You can also retrieve it from the API.

From the hub host:

```bash
cd ~/GPU-Dashboard/deploy/standalone
set -a
source .env
set +a

TOKEN=$(
  curl -fsS -X POST \
    http://127.0.0.1:13000/api/collections/users/auth-with-password \
    -H 'Content-Type: application/json' \
    -d "{\"identity\":\"${ACCOUNT_EMAIL:-wingene@internal.local}\",\"password\":\"${USER_PASSWORD}\"}" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])'
)

curl -fsS \
  http://127.0.0.1:13000/api/beszel/getkey \
  -H "Authorization: Bearer $TOKEN"
```

The result contains something similar to:

```text
ssh-ed25519 AAAA...
```

Use that value as `HUB_SSH_PUBLIC_KEY` on every monitored node.

## 3. Prepare a GPU node

First identify the host and its base disk device.

```bash
hostname
nvidia-smi -L
lsblk -d -o NAME,TYPE,SIZE,MODEL
```

For SMART monitoring, use a **base device**, not a partition.

Examples:

```text
/dev/nvme0
/dev/sda
```

Which one you get depends on the storage hardware, not the OS or brand of
node -- it's not arbitrary:

- **NVMe** drives attached directly (no hardware RAID controller in the
  way) show up as `/dev/nvme0`, `/dev/nvme1`, ... -- one per physical drive.
- **SAS/SATA drives behind a hardware RAID controller** (Dell PERC,
  Broadcom MegaRAID, etc.) show up as `/dev/sda`, `/dev/sdb`, ... instead,
  *even if the underlying drives are themselves SSDs* -- the controller is
  what determines the device naming `lsblk` reports, not the drive
  technology. `lsblk`'s `MODEL` column naming the controller itself (e.g.
  "PERC H745 Adp") rather than a drive model number is the tell.

Either way, this only ever gets confirmed by actually running `lsblk` on
that specific host -- never inferred from what another host in the same
cluster uses, even one that looks identical on paper.

Do not blindly copy the disk path from another machine.

### Recommended: create a node `.env`

Using a `.env` file makes later `up`, `down`, `pull`, and restart operations much easier.

On the GPU node:

```bash
cd ~/GPU-Dashboard/deploy/standalone

cat > .env.node <<'EOF'
HOSTNAME=wingene-77
HUB_URL=http://192.168.1.76:13000
HUB_SSH_PUBLIC_KEY=ssh-ed25519 AAAA_REPLACE_ME
SMART_DEVICE_1=/dev/nvme0
EOF
```

Or, on a node behind a hardware RAID controller (`lsblk` shows `/dev/sda`
etc. instead -- see above):

```bash
cat > .env.node <<'EOF'
HOSTNAME=h30laimgpu05
HUB_URL=http://192.168.1.76:13000
HUB_SSH_PUBLIC_KEY=ssh-ed25519 AAAA_REPLACE_ME
SMART_DEVICE_1=/dev/sda
EOF
```

Edit the four values for the actual machine.

Start the complete node stack:

```bash
docker compose \
  --env-file .env.node \
  -f monitored-node-compose.yml \
  pull

docker compose \
  --env-file .env.node \
  -f monitored-node-compose.yml \
  up -d
```

Verify:

```bash
docker compose \
  --env-file .env.node \
  -f monitored-node-compose.yml \
  ps

curl -fsS http://127.0.0.1:5051/metrics >/dev/null && echo "nvitop-exporter OK"
curl -fsS http://127.0.0.1:5052/metrics >/dev/null && echo "gpu-process-exporter OK"
```

### Same deployment without `.env.node`

```bash
HOSTNAME=wingene-77 \
HUB_URL=http://192.168.1.76:13000 \
HUB_SSH_PUBLIC_KEY="ssh-ed25519 AAAA..." \
SMART_DEVICE_1=/dev/nvme0 \
docker compose -f monitored-node-compose.yml up -d
```

## 4. Register the node in Beszel

Starting the agent does not automatically create a system record in the hub.

In the dashboard:

1. Open `http://192.168.1.76:13000`
2. Click **Add System**
3. Enter the node name/IP
4. Use agent port `45876`
5. Save

The system should move from `pending` to `up` after the hub connects successfully.

## 5. Kubernetes / containerd node

Kubernetes pods are not visible through Docker's socket, so a Kubernetes node also needs CRI access.

Find the real CRI socket:

```bash
cat /etc/crictl.yaml 2>/dev/null || true

ls -la \
  /run/containerd/containerd.sock \
  /var/run/containerd/containerd.sock \
  /var/run/k3s/containerd/containerd.sock 2>/dev/null
```

Confirm the pod log directory if you want CRI container logs in Beszel:

```bash
ls -ld /var/log/pods
```

Example `.env.node` for a normal containerd node:

```dotenv
HOSTNAME=h30laimgpu05
HUB_URL=http://192.168.1.76:13000
HUB_SSH_PUBLIC_KEY=ssh-ed25519 AAAA_REPLACE_ME
SMART_DEVICE_1=/dev/sda

CRI_SOCKET_PATH=/run/containerd/containerd.sock
CRI_MOUNT_PATH=/run/containerd/containerd.sock
CRI_LOG_PATH=/var/log/pods
```

Start it:

```bash
docker compose \
  --env-file .env.node \
  -f monitored-node-compose.yml \
  up -d
```

This enables both:

- Beszel CRI container visibility / logs
- GPU process → Kubernetes pod/container attribution

### Nested k3s/containerd inside another Docker container

If the Kubernetes runtime socket lives inside another Docker container, use `CRI_EXEC_CONTAINER` instead of trying to bind-mount that socket.

Example:

```bash
HOSTNAME=gpu-node \
HUB_URL=http://192.168.1.76:13000 \
HUB_SSH_PUBLIC_KEY="ssh-ed25519 AAAA..." \
SMART_DEVICE_1=/dev/nvme0 \
CRI_SOCKET_PATH=/run/k3s/containerd/containerd.sock \
CRI_EXEC_CONTAINER=sandbox-docker \
docker compose -f monitored-node-compose.yml up -d
```

## 6. Unified-memory ARM64 NVIDIA systems

Most amd64 GPU nodes use:

```text
GPU_COLLECTOR=nvidia-smi
```

For unified-memory systems such as GB10, use both collectors:

```bash
GPU_COLLECTOR=nvml,nvidia-smi \
docker compose \
  --env-file .env.node \
  -f monitored-node-compose.yml \
  up -d
```

This is needed because `nvidia-smi` CLI memory fields can be unavailable on those systems while NVML still reports usable memory data.

## 7. Firewall

On every monitored GPU node, only the hub should need access to exporter ports.

For the current hub:

```bash
sudo ufw allow from 192.168.1.76 to any port 5051 proto tcp
sudo ufw allow from 192.168.1.76 to any port 5052 proto tcp
sudo ufw deny 5051/tcp
sudo ufw deny 5052/tcp
```

The Beszel agent also listens on `45876`; allow that from the hub if the node firewall blocks it:

```bash
sudo ufw allow from 192.168.1.76 to any port 45876 proto tcp
```

---

# Slack live GPU dashboard

`deploy/standalone/slack-monitor-compose.yml` can maintain one persistent GPU status message in Slack and update it in place.

## Initial setup

Create a Slack App and give the bot `chat:write`, install it to the workspace, invite it to the target channel, then collect:

- Bot token: `xoxb-...`
- Channel ID: `C...`

On the hub host:

```bash
cd ~/GPU-Dashboard/deploy/standalone
cp -n .env.example .env
```

Set:

```dotenv
USER_PASSWORD=the-same-password-used-by-beszel
SLACK_BOT_TOKEN=xoxb-...
SLACK_CHANNEL_ID=C...
```

Start it:

```bash
docker compose -f slack-monitor-compose.yml up -d --build
```

Useful commands:

```bash
docker compose -f slack-monitor-compose.yml ps
docker logs -f gpu-slack-monitor
docker compose -f slack-monitor-compose.yml restart
```

After changing Slack App settings, force a fresh session with:

```bash
docker compose -f slack-monitor-compose.yml restart
```

Read the persisted Slack message state:

```bash
docker exec gpu-slack-monitor cat /data/state.json
```

---

# Exporters only

Normally use `monitored-node-compose.yml`. If you only want the two GPU exporters, use `exporter-compose.yml`.

Plain Docker host:

```bash
cd ~/GPU-Dashboard/deploy/standalone

HOSTNAME=wingene-77 \
docker compose -f exporter-compose.yml up -d
```

Kubernetes/containerd host:

```bash
CRI_SOCKET_PATH=/run/containerd/containerd.sock \
CRI_MOUNT_PATH=/run/containerd/containerd.sock \
HOSTNAME=gpu-node \
docker compose -f exporter-compose.yml up -d
```

Verify:

```bash
curl -fsS http://127.0.0.1:5051/metrics | head
curl -fsS http://127.0.0.1:5052/metrics | head
```

---

# Build images from source

Published images are normally enough. Build from source only when changing exporter code.

Validate both amd64 and arm64 builds:

```bash
cd ~/GPU-Dashboard
VERSION=v1.5.0 ./deploy/build-images.sh
```

Build and push to GHCR:

```bash
docker login ghcr.io

docker run --privileged --rm \
  tonistiigi/binfmt --install all

VERSION=v1.5.0 ./deploy/build-images.sh --push
```

`build-images.sh` builds both:

```text
ghcr.io/richard880502/gpu-dashboard/nvitop-exporter
ghcr.io/richard880502/gpu-dashboard/gpu-process-exporter
```

---

# Troubleshooting command cookbook

## Compose says a required variable is missing

Check what the compose file resolves to:

```bash
docker compose \
  --env-file .env.node \
  -f monitored-node-compose.yml \
  config
```

If the service is already running, inspect its current environment:

```bash
docker inspect beszel-agent \
  --format '{{range .Config.Env}}{{println .}}{{end}}'
```

## Agent is running but the system is `pending`

Check the agent:

```bash
docker logs --tail 200 beszel-agent
ss -lntp | grep 45876
```

From the hub, test network reachability:

```bash
nc -vz <GPU_NODE_IP> 45876
```

Then confirm:

- the system exists in the Beszel UI
- its IP is correct
- port is `45876`
- `HUB_SSH_PUBLIC_KEY` matches the current hub

## GPU is missing in the dashboard

```bash
nvidia-smi
docker exec beszel-agent nvidia-smi
docker logs --tail 200 beszel-agent
```

Also inspect the collector:

```bash
docker inspect beszel-agent \
  --format '{{range .Config.Env}}{{println .}}{{end}}' \
  | grep GPU_COLLECTOR
```

## `Failed to initialize NVML: Unknown Error` inside the containers

Symptom: a node's GPU stats stop updating or read 0%, GPU processes disappear
(or show up on `nvidia-smi` but not in the dashboard), and
`http://<node>:5052/metrics` returns HTTP 500 -- while `nvidia-smi` on the
host itself works fine. Seen on wingene-82 (GB10).

```bash
# host works, containers don't?
nvidia-smi -L
for c in beszel-agent nvitop-exporter gpu-process-exporter; do
  echo -n "$c: "; docker exec $c nvidia-smi -L 2>&1 | head -1
done
```

If the containers print `Failed to initialize NVML: Unknown Error`, this is the
known NVIDIA container issue: with Docker's `systemd` cgroup driver
(`docker info | grep -i cgroup`), GPU access granted only through `gpus: all`
is dropped when systemd reloads (`systemctl daemon-reload`, an unattended
upgrade, ...). The containers keep running but can no longer open the GPU.

**Quick fix** -- recreate the monitoring containers (restarts only these; works
until the next reload):

```bash
docker restart beszel-agent nvitop-exporter gpu-process-exporter
```

**Permanent fix** -- list this host's NVIDIA device nodes explicitly, which
survives the reload. On the node, in `deploy/standalone`:

```bash
./gen-nvidia-devices.sh          # monitored-node-compose.yml: all three services
# exporter-compose.yml instead:  ./gen-nvidia-devices.sh nvitop-exporter gpu-process-exporter

docker compose --env-file .env.node \
  -f monitored-node-compose.yml \
  -f nvidia-devices.override.yml \
  up -d
```

The generated `nvidia-devices.override.yml` is specific to the host (its number
of GPUs) and is git-ignored. Include `-f nvidia-devices.override.yml` in every
later `docker compose` command for that node, or the devices are dropped again
on the next recreate. Changing Docker's cgroup driver to `cgroupfs` also works
but restarts every container on the host, so prefer the override.

`gpu-process-exporter` v1.4.1+ no longer returns HTTP 500 in this state: it
logs the `nvidia-smi` error (`docker logs gpu-process-exporter`) and reports
no processes until GPU access is restored.

## GPU process shows as `host` instead of a container

Since agent v2.10.0 the agent attributes GPU processes itself. Check that it
runs in the host's PID namespace with `HOST_PROC=/proc` (see
[GPU process attribution](#gpu-process-attribution)):

```bash
docker inspect beszel-agent --format 'pid={{.HostConfig.PidMode}} {{range .Config.Env}}{{println .}}{{end}}' | grep -E "pid=|HOST_PROC"
docker logs beszel-agent 2>&1 | grep -i "attribution"   # "GPU process attribution from host /proc"
docker exec beszel-agent nvidia-smi --query-compute-apps=pid --format=csv,noheader   # must list the GPU processes
```

Older agents (or agents without `HOST_PROC`) read gpu-process-exporter instead.
For Docker workloads:

```bash
docker ps
docker exec gpu-process-exporter ls -l /var/run/docker.sock
docker logs --tail 200 gpu-process-exporter
```

For Kubernetes workloads:

```bash
ls -l /run/containerd/containerd.sock
docker exec gpu-process-exporter crictl \
  --runtime-endpoint unix:///run/containerd/containerd.sock ps
```

If the socket path is different, use the actual `CRI_SOCKET_PATH` configured on that node.

## CRI container is visible but Logs is empty

Make sure the pod log directory is mounted:

```bash
ls -ld /var/log/pods
```

Then set:

```dotenv
CRI_LOG_PATH=/var/log/pods
```

and recreate the node stack:

```bash
docker compose \
  --env-file .env.node \
  -f monitored-node-compose.yml \
  up -d
```

## Wrong SMART device

Never guess the device path.

```bash
lsblk -d -o NAME,TYPE,SIZE,MODEL
```

Use the base device, for example `/dev/nvme0` or `/dev/sda`, not a partition such as `/dev/nvme0n1p1`.

## YAML / Compose syntax check

```bash
docker compose \
  --env-file .env.node \
  -f monitored-node-compose.yml \
  config >/dev/null && echo "Compose config OK"
```

---

# Repository layout

```text
GPU-Dashboard/
├── inventory/
│   └── servers.yaml
├── deploy/
│   ├── build-images.sh
│   ├── install-exporter.sh
│   ├── docker/
│   │   ├── nvitop-exporter/
│   │   ├── gpu-process-exporter/
│   │   └── slack-monitor/
│   ├── standalone/
│   │   ├── beszel-hub-compose.yml
│   │   ├── beszel-agent-compose.yml
│   │   ├── exporter-compose.yml
│   │   ├── monitored-node-compose.yml
│   │   └── slack-monitor-compose.yml
│   └── beszel-fork/
└── docs/
    └── beszel-integration-research.md
```

# Components

| Component | Purpose |
| --- | --- |
| Beszel Hub | Central web dashboard and metric storage |
| Beszel Agent | Host, container, SMART, and GPU collection |
| nvitop-exporter | Detailed NVIDIA GPU and per-process metrics |
| gpu-process-exporter | Legacy: PID → Docker/CRI/Kubernetes workload attribution, now done by the agent itself (v2.10.0+) |
| Beszel fork | GPU process drill-down and attribution integration |
| Slack monitor | Optional persistent cluster status message |

## GPU process attribution

Which container, Kubernetes pod or host process owns each GPU process is
worked out by the agent itself (since agent v2.10.0; before that by
gpu-process-exporter on `:5052`). It lists GPU processes with `nvidia-smi`,
reads each PID's `/proc/<pid>/cgroup` for its container id, and names it from
the Docker API or `crictl` (`k8s:<namespace>/<pod>/<container>`), or
`host:<process>` if it isn't in a container. The agent container needs:

- `--pid=host` (compose: `pid: host`): drivers 580+ only list other
  containers' GPU processes from the host's PID namespace.
- `HOST_PROC=/proc`: turns the attribution on. Without it the agent keeps
  reading gpu-process-exporter.
- `/etc/passwd:/host/etc/passwd:ro`: process owners' user names.

`deploy/standalone/upgrade-agent.py` and the compose templates set all three.
After upgrading a node, gpu-process-exporter can be removed:
`docker rm -f gpu-process-exporter`.

The GPU panel's **Ports** column shows the host ports a container publishes,
as `host→container` (`18000→8000`, `127.0.0.1:9000→9000`, `53→53/udp`;
consecutive ports are merged into a range, more than three fold into `+N`,
hover for the full list).

A `network_mode: host` container has no mapping (Docker publishes nothing for
it), so the agent reads the ports it actually listens on instead and shows them
under a small `listen` tag (`listen 8000, 8265`; vLLM's API port, for example).
That works from the host's `/proc` (the same `--pid=host` + `HOST_PROC=/proc`
as the process attribution above):

- only TCP sockets in the LISTEN state that belong to the container's own
  processes (matched by socket inode, since a host-network namespace lists the
  whole machine's sockets), bound to a non-loopback address, so a service that
  listens on `127.0.0.1` only isn't shown;
- sockets held only by **Ray runtime processes** are left out (raylet, the
  `ray::` workers and actors, the dashboard and its agents, the GCS, log
  monitor...; recognized from the process cmdline), so a Ray container shows
  its service port and not the dozens of internal ones. Ray Serve's own actors
  (`ray::ServeReplica...`, `ray::ProxyActor`) are kept, they are the service.
  A process whose cmdline can't be read is treated as an ordinary one;
- consecutive ports become a range, ports below 32768 come first (higher ones
  are normally a runtime's internal workers), at most 20 entries are kept;
- only containers that currently run GPU processes are looked at, refreshed
  every 30 seconds;
- the agent has to be allowed to read the container's `/proc/<pid>/fd`.
  That works as root when the container's processes have no more capabilities
  than the agent. For a privileged container (or one with extra capabilities)
  add `SYS_PTRACE` to the agent's `cap_add` (`--cap-add SYS_PTRACE`); the
  agent logs `Listening ports: can't read the fds ...` once when it can't.

A container that runs a Ray node gets a **Ray head** or **Ray worker** badge:
head = it runs something only the head has (`gcs_server`, the dashboard,
`ray start --head`); worker = it only joins a head (`raylet`,
`ray start --address=...`). A worker has no service port of its own: the badge
is followed by `→ <head host>` (from `--address` / the raylet's
`--gcs-address`) when known, and the tooltip says the service ports are on the
head node. In a vLLM-on-Ray cluster that is where `vllm serve --port N` runs.
The agent's portMap text for these is `R:head;L:8287` / `R:worker=10.0.0.1`.

`host network` means the container is on the host network but nothing external
is listening (or it can't be read). A node whose agent is older than this
column falls back to the host ports of the Containers page, shown muted and
marked "host ports only (older agent)"; `—` is a host or Kubernetes process
with neither.

# Why the Beszel fork exists

Upstream Beszel provides the lightweight host/container monitoring foundation. This repository's fork adds the GPU-specific pieces needed for a shared GPU cluster, especially GPU process inspection and workload attribution.

The earlier Prometheus + Grafana stack has been retired. Detailed implementation history and bug notes are kept in [`docs/beszel-integration-research.md`](docs/beszel-integration-research.md).

# Known gaps

- Hub database backup is not automated yet.
- AlertManager-style notification routing is not included.
- Triton and vLLM application-level metrics are not included yet.

## Services Analytics (CPU / GPU monthly usage)

The Hub fork includes a Services Analytics page at `/services-analytics` (sign in first).
It reports **CPU core-hours**, **GPU utilization-equivalent hours**,
**GPU-active clock-hours**, and **VRAM GiB-hours** by service, month and
monitored host. GPU-active clock-hours count an hour as one if that service
had any observed GPU process, GPU utilization, or VRAM occupancy in the hour.
A service observed in both 10:00–11:00 and 11:00–12:00 counts two distinct
active hours, regardless of the number of samples in each hour. Unlike Beszel's regular
30-day `container_stats` history, the daily `service_usage_daily` totals
are retained indefinitely.

- Build the **Hub**, not every monitored Agent, after checking out the
  `feature/service-usage-history-on-v0.22.0` branch.
- Back up the Hub's persistent `/beszel_data` before upgrading because the
  first start applies new PocketBase migrations.
- New statistics begin after the first successful pair of polls; earlier lost
  GPU process history is not reconstructed.
- To group multiple container replicas under one service, put this entry
  in the Hub Compose environment file:

  ```dotenv
  SERVICE_USAGE_GROUPS='{"vllm":["vllm-*"],"whisperx":["whisperx-*","asr-*"]}'
  ```

  The `deploy/standalone/beszel-hub-compose.yml` passes the setting through
  to the Hub. Restart the Hub after changing it. Without a mapping, each
  container name is reported as an independent service.
- The dashboard reports the *measured* CPU/GPU durations beside each service.
  A period without sufficient telemetry is unknown, not zero.
- GPU utilization-equivalent hours are **not** GPU reservation/billing hours.
- GPU-active clock-hours are **presence buckets** (rounded per hour), not actual
  seconds used or billed allocation. If a service uses GPU for only a minute
  within an hour, that hour still counts once; multiple replicas in the
  same hour count once per logical service in the all-hosts dashboard.
- The new hourly occupancy collection starts counting after deployment and
  does not infer past hourly occupancy from earlier daily totals.

See [the implementation and metric definition](docs/service-usage-history.md)
for build commands, calculation caveats and the migration plan.

# Third-party components

## spark_hwmon (ARM, DGX Spark / GB10)

[`spark_hwmon`](https://github.com/antheas/spark_hwmon) (kernel module `spbm`,
GPL-2.0, by antheas) is a community Linux driver for the NVIDIA DGX Spark. It
is the only way we found to get CPU power on that machine: a stock GB10 has no
powercap, no hwmon power sensors and no IPMI, `nvidia-smi` reports only the GPU
(its `Module` power and the power limits are `N/A`), and the NVIDIA forums
confirm there is no official way to read the Grace/CPU power.

The module reads the SoC's power-budget telemetry (the `SPBM` region described
by the `NVDA8800` ACPI device) and exposes it as a hwmon device named `spbm`,
with power, cumulative energy and temperature channels. Its own README says it
is AI-assisted code and that the firmware interface is still changing, and some
of its files (`power_cap`) can change the machine's power limits, so treat it
as experimental. **The agent only reads it and never writes.** It is meant for
`wingene-82`, the only DGX Spark in the cluster.

**What the agent does on ARM.** CPU power comes from powercap when it exists
(Intel / AMD), else from the MSR (x86), else, on ARM, from the `spbm` hwmon
device: it adds the cumulative energy of the `cpu_p` and `cpu_e` channels (the
performance and efficiency core clusters) and divides by the elapsed time. The
`pkg` / `soc_pkg` channels are not used because they include the GPU, which is
recorded separately and would be counted twice. That makes it CPU **core**
power, without the memory controller and the rest of the SoC, so it reads a
little lower than an x86 package. The hwmon energy files are in microjoules but
the firmware counter behind them is a 32-bit millijoule count, so the agent
handles the wrap-around in millijoules. If a channel is missing or unreadable
no CPU power is reported (never a partial sum). Containers see the host's
`/sys/class/hwmon` by default, so nothing needs to be mounted; `HWMON_PATH`
overrides the directory.

**Install** (on the Spark itself; needs kernel 6.11+ with headers and the
`NVDA8800` ACPI device, which `wingene-82` has):

```bash
sudo apt install -y dkms git
git clone https://github.com/antheas/spark_hwmon.git
cd spark_hwmon
sudo dkms add .
sudo dkms build spbm/0.3.0
sudo dkms install spbm/0.3.0
```

With Secure Boot enabled (as on `wingene-82`) the module has to be signed:
`dkms install` asks to create a MOK key, then reboot and enrol it in the blue
"Perform MOK management" screen (Enroll MOK, Continue, the password you set).
DKMS rebuilds the module when the kernel is updated.

**Check** that it works, and what the agent will read:

```bash
lsmod | grep spbm
for d in /sys/class/hwmon/hwmon*; do
  [ "$(cat $d/name)" = spbm ] || continue
  echo "$d"
  for f in $d/energy*_label; do echo "$(cat $f): $(cat ${f%_label}_input) uJ"; done
done
```

The labels should include `cpu_p` and `cpu_e`. Run it twice a few seconds apart:
the values only grow, and the difference in joules divided by the seconds is the
power the agent will report. Then restart the agent (no powercap mount) and look
for `CPU power from hwmon spbm` in `docker logs beszel-agent`.

**Remove:**

```bash
sudo dkms remove spbm/0.3.0 --all
```

Do not write to the `power_cap` files of the module. The agent keeps working
without it, it just has no CPU power for that host.

## dgx-spark-fan-control (ARM, DGX Spark / GB10)

[`dgx-spark-fan-control`](https://github.com/christopherowen/dgx-spark-fan-control)
(kernel module `dgx_ec_fan_control`, GPL-2.0, by Christopher Owen) is a
community driver for the DGX Spark's embedded controller (EC). `wingene-82` has
DKMS package `dgx-spark-fan-control/0.1.5`. It is the only source of fan speed
on that machine: GB10 has no separate GPU fan (`nvidia-smi` reports fan speed
`N/A`), and the two system fans cool the whole SoC, GPU included.

The module adds:

- a hwmon device named `dgx_ec_fan` with two read-only RPM sensors
  (`fan1_input`, `fan2_input`)
- a thermal cooling device `dgx_ec_fan_floor`: state 0 is NVIDIA's automatic
  fan curve, states 1–12 set a minimum RPM (12 is about 9000 / 13500 RPM).
  These are floors only: the EC keeps applying its own cooling policy and can
  run the fans faster.
- an optional service, `dgx-fan-control.service`, that moves the floor with
  temperature. It is enabled on `wingene-82`, so its fan speed changes with
  load and is not NVIDIA's stock curve.

**What the agent does.** Nothing new is needed: the agent reads every hwmon
`fan*_input` and shows them in the fan chart on the system page, here as
`dgx_ec_fan_fan1` and `dgx_ec_fan_fan2` (`FAN_SENSORS` filters them like any
other fan). The agent only reads the RPM files. It never touches the cooling
device.

**Restart the agent after the module loads.** The agent looks for fan sensors
once, when it starts. If its container starts before the module has loaded at
boot, it finds no fans and reports none until it is restarted. That happened on
`wingene-82`: the agent started at 08:49:58 and the `dgx_ec_fan` hwmon device
appeared at 08:50:51. After a reboot, if the fan chart is missing:

```bash
cd ~/gpu-dashboard && docker compose restart beszel-agent
```

**Install and remove:** follow the project's
[installation guide](https://github.com/christopherowen/dgx-spark-fan-control/blob/main/docs/installation.md)
(DKMS build, Secure Boot signing and MOK enrolment, choice of startup mode) and
[maintenance guide](https://github.com/christopherowen/dgx-spark-fan-control/blob/main/docs/maintenance.md).

**Check:**

```bash
for d in /sys/class/hwmon/hwmon*; do
  [ "$(cat $d/name)" = dgx_ec_fan ] && echo "$d: $(cat $d/fan1_input) / $(cat $d/fan2_input) RPM"
done
for c in /sys/class/thermal/cooling_device*; do
  [ "$(cat $c/type)" = dgx_ec_fan_floor ] && echo "floor state $(cat $c/cur_state)/$(cat $c/max_state)"
done
systemctl status dgx-fan-control.service
```

**Back to NVIDIA's own fan curve:**

```bash
sudo systemctl stop dgx-fan-control.service
sudo dgx-fan-control automatic     # floor state 0/12
```

Run `sudo systemctl disable dgx-fan-control.service` as well to keep it that way
after a reboot. Without the module the agent keeps working, it just has no fan
speed for that host.
