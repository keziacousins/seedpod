#!/usr/bin/env bash
# The base image layer (DR-0057 decision 2), for Ubuntu 24.04 on amd64 or arm64.
# Run as root on a fresh VM, with seedpod-boot next to this script:
#   ssh root@<vm> 'bash -s' < setup.sh        (after copying seedpod-boot to /tmp/seedpod-boot)
# Then run seal.sh, power off, and save the image.
#
# Installs: build tools, git, gh, jq, ripgrep, tmux, Node 24, Docker, uv with Python 3.12,
# Claude Code, Tailscale (not logged in), and the seedpod-boot entrypoint.
# Makes the user `agent`, with passwordless sudo and the docker group. Docker access is root
# access, so sudo adds nothing that the docker group does not give.
# A project's own toolchain is its project layer, not this one.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
APT="apt-get -y -q -o Dpkg::Options::=--force-confold"
ARCH="$(dpkg --print-architecture)"

# DigitalOcean gives root an expired password when a droplet has no account key. That makes sudo
# and su fail even for root, so clear the expiry first. seal.sh locks the password.
chage -d "$(date +%F)" -M 99999 root

echo "==> wait for cloud-init and apt"
cloud-init status --wait > /dev/null || true

echo "==> apt repositories"
install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli.gpg
echo "deb [arch=$ARCH signed-by=/etc/apt/keyrings/githubcli.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/githubcli.list
curl -fsSL https://pkgs.tailscale.com/stable/ubuntu/noble.noarmor.gpg -o /etc/apt/keyrings/tailscale.gpg
echo "deb [signed-by=/etc/apt/keyrings/tailscale.gpg] https://pkgs.tailscale.com/stable/ubuntu noble main" > /etc/apt/sources.list.d/tailscale.list

echo "==> packages"
$APT update
$APT upgrade
$APT install build-essential curl unzip git gh jq ripgrep tmux htop python3 nodejs \
  docker.io docker-compose-v2 tailscale ufw
systemctl disable --now tailscaled  # installed, not running: DR-0057 decision 4 starts it with a key

echo "==> user agent"
id agent > /dev/null 2>&1 || useradd -m -s /bin/bash agent
usermod -aG docker agent
echo 'agent ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/90-agent
chmod 0440 /etc/sudoers.d/90-agent
visudo -cf /etc/sudoers.d/90-agent

echo "==> uv, Python and Claude Code for agent"
runuser -l agent -c 'curl -LsSf https://astral.sh/uv/install.sh | sh && ~/.local/bin/uv python install 3.12'
runuser -l agent -c 'curl -fsSL https://claude.ai/install.sh | bash'

echo "==> seedpod-boot"
install -m 0755 /tmp/seedpod-boot /usr/local/sbin/seedpod-boot

echo "==> SSH: keys only"
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' > /etc/ssh/sshd_config.d/10-keys-only.conf
sshd -t

echo "==> ufw (the provider firewall is the outer one)"
ufw allow 22/tcp
ufw default deny incoming
ufw --force enable

echo "==> versions"
for c in git gh node npm docker python3 tailscale; do printf '    %-10s %s\n' "$c" "$(command -v $c > /dev/null && echo ok || echo MISSING)"; done
runuser -l agent -c 'printf "    %-10s %s\n" uv "$(~/.local/bin/uv --version)" claude "$(~/.local/bin/claude --version)"'
