#!/usr/bin/env bash
# Run as root as the last step before the image is saved. It removes what must not be shared
# between instances: the builder's SSH key, the host keys, and cloud-init's record of this VM.
# Each new VM makes its own host keys on first boot, and seedpod pins them (DR-0055 decision 8).
set -euo pipefail
apt-get -y -q autoremove
apt-get clean
# DigitalOcean gives root an expired password when a droplet has no account key, and an expired
# password blocks key logins. Clear the expiry, then lock the password: logins are by key only.
chage -d "$(date +%F)" -M 99999 root
passwd -l root > /dev/null
rm -f /root/.ssh/authorized_keys /home/agent/.ssh/authorized_keys
rm -f /etc/ssh/ssh_host_*
rm -f /tmp/seedpod-boot /tmp/seedpod-swap /tmp/seedpod-swap.service
cloud-init clean --logs
truncate -s 0 /etc/machine-id
journalctl --rotate > /dev/null 2>&1 || true
journalctl --vacuum-time=1s > /dev/null 2>&1 || true
rm -f /root/.bash_history /home/agent/.bash_history
# The temporary build user, if the build used one. Its own session is still open, so force it.
if id builder > /dev/null 2>&1; then
  userdel -rf builder 2> /dev/null || true
  rm -f /etc/sudoers.d/90-cloud-init-users
fi
sync
