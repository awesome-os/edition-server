# awesome-os/edition-server

Zero-dependency Awesome-OS Server Edition Capability (`io.github.awesome-os.edition-server`).

Adapts CachyOS `Server-Edition`, `cachyos-server-settings`, and `cachyos-wsl` into declarative Awesome-OS capability profiles:

- **Headless Server (`headless-server`)** -> Zero-GUI bare-metal server capability bundle with BBR networking, server sysctl tuning, atomic updates, and hardened SSH
- **Cloud VM (`cloud-vm`)** -> Minimal hypervisor guest profile supporting `x86_64`, `x86_64_v3`, `znver4`, and `aarch64` with VirtIO capabilities, serial console, and `cloud-init` seed rendering
- **WSL2 (`wsl2`)** -> Windows Subsystem for Linux 2 capability bundle with systemd boot, Windows interop, automount metadata, and `/etc/wsl.conf` rendering

## Commands

```bash
npm run build:prebuilt
npm test
```

## License

Apache-2.0 (2027 AwesomeOs contributors)
