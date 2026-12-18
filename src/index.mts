/**
 * @file src/index.mts
 * @description Awesome-OS Server Edition Capability (`io.github.awesome-os.edition-server`).
 * Adapts CachyOS Server-Edition, cachyos-server-settings, and cachyos-wsl into
 * declarative Awesome-OS capability profiles, wsl.conf rendering, and cloud-init seed generation.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type ServerArch = 'x86_64' | 'x86_64_v3' | 'znver4' | 'aarch64';
export type ServerProfileId = 'headless-server' | 'cloud-vm' | 'wsl2';

export interface ServerTargetObject {
  readonly profile: string;
  readonly arch?: ServerArch;
}

export type ServerTargetInput = string | ServerTargetObject;

export interface ArchDefinition {
  readonly id: ServerArch;
  readonly label: string;
  readonly capabilityTag: string;
  readonly serialConsole: string;
  readonly kernelCapability: string;
}

export interface WslDefaults {
  readonly boot: {
    readonly systemd: boolean;
    readonly command: string;
  };
  readonly automount: {
    readonly enabled: boolean;
    readonly mountFsTab: boolean;
    readonly root: string;
    readonly options: string;
  };
  readonly network: {
    readonly generateHosts: boolean;
    readonly generateResolvConf: boolean;
    readonly hostname: string;
  };
  readonly interop: {
    readonly enabled: boolean;
    readonly appendWindowsPath: boolean;
  };
  readonly user: {
    readonly default: string;
  };
}

interface RawServerProfile {
  readonly id: ServerProfileId;
  readonly aliases: readonly string[];
  readonly name: string;
  readonly description: string;
  readonly headless: boolean;
  readonly defaultArch: ServerArch;
  readonly supportedArchitectures: readonly ServerArch[];
  readonly bootloader: string;
  readonly initSystem: string;
  readonly capabilities: readonly string[];
  readonly services: readonly string[];
  readonly sysctl: Readonly<Record<string, string>>;
  readonly wslDefaults?: WslDefaults;
}

interface EditionCatalog {
  readonly schemaVersion: number;
  readonly edition: string;
  readonly architectures: readonly ArchDefinition[];
  readonly baseServerSysctl: Readonly<Record<string, string>>;
  readonly profiles: readonly RawServerProfile[];
}

export interface ResolvedServerProfile {
  readonly id: ServerProfileId;
  readonly name: string;
  readonly description: string;
  readonly headless: boolean;
  readonly arch: ServerArch;
  readonly archLabel: string;
  readonly capabilityTag: string;
  readonly kernelCapability: string | null;
  readonly serialConsole: string;
  readonly bootloader: string;
  readonly initSystem: string;
  readonly capabilities: readonly string[];
  readonly services: readonly string[];
  readonly sysctl: Readonly<Record<string, string>>;
  readonly wslDefaults?: WslDefaults;
}

export interface WslConfOptions {
  readonly systemd?: boolean;
  readonly bootCommand?: string;
  readonly automountEnabled?: boolean;
  readonly mountFsTab?: boolean;
  readonly automountRoot?: string;
  readonly automountOptions?: string;
  readonly generateHosts?: boolean;
  readonly generateResolvConf?: boolean;
  readonly hostname?: string;
  readonly interopEnabled?: boolean;
  readonly appendWindowsPath?: boolean;
  readonly defaultUser?: string;
}

export interface CloudInitSeedOptions {
  readonly hostname?: string;
  readonly instanceId?: string;
  readonly arch?: ServerArch;
  readonly username?: string;
  readonly sshAuthorizedKeys?: readonly string[];
  readonly extraCapabilities?: readonly string[];
  readonly timezone?: string;
  readonly dhcp?: boolean;
  readonly staticIpv4?: string;
  readonly gatewayIpv4?: string;
  readonly dnsServers?: readonly string[];
  readonly runcmd?: readonly string[];
}

export interface CloudInitSeed {
  readonly userData: string;
  readonly metaData: string;
  readonly networkConfig: string;
  readonly profile: ResolvedServerProfile;
  readonly requiredCapabilities: readonly string[];
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(
  readFileSync(join(root, 'edition.json'), 'utf8'),
) as EditionCatalog;

const ARCH_SET = new Set<string>(catalog.architectures.map((a) => a.id));

function parseTarget(target: ServerTargetInput): { profileKey: string; arch?: ServerArch } {
  if (typeof target === 'object' && target !== null) {
    return { profileKey: target.profile.trim().toLowerCase(), arch: target.arch };
  }
  const normalized = target.trim().toLowerCase();
  if (normalized.includes(':')) {
    const [profileKey, archPart] = normalized.split(':', 2);
    if (!ARCH_SET.has(archPart)) {
      throw new Error(`Unsupported server architecture "${archPart}" in target "${target}"`);
    }
    return { profileKey, arch: archPart as ServerArch };
  }
  for (const archDef of catalog.architectures) {
    const suffix = `-${archDef.id}`;
    if (normalized.endsWith(suffix) && normalized.length > suffix.length) {
      return {
        profileKey: normalized.slice(0, -suffix.length),
        arch: archDef.id,
      };
    }
  }
  return { profileKey: normalized };
}

function findRawProfile(profileKey: string): RawServerProfile {
  const match = catalog.profiles.find(
    (p) => p.id === profileKey || p.aliases.includes(profileKey),
  );
  if (!match) {
    const valid = catalog.profiles.map((p) => p.id).join(', ');
    throw new Error(`Unknown server edition profile "${profileKey}". Expected one of: ${valid}`);
  }
  return match;
}

function findArch(arch: ServerArch): ArchDefinition {
  const match = catalog.architectures.find((a) => a.id === arch);
  if (!match) {
    const valid = catalog.architectures.map((a) => a.id).join(', ');
    throw new Error(`Unsupported server architecture "${arch}". Expected one of: ${valid}`);
  }
  return match;
}

function dedupeStrings(items: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

/**
 * Resolves a declarative Server Edition profile (`headless-server`, `cloud-vm`, or `wsl2`)
 * for the requested target and optional CPU architecture tier (`x86_64`, `x86_64_v3`, `znver4`, `aarch64`).
 */
export function getServerProfile(target: ServerTargetInput = 'headless-server'): ResolvedServerProfile {
  const { profileKey, arch: requestedArch } = parseTarget(target);
  const raw = findRawProfile(profileKey);
  const resolvedArch = requestedArch ?? raw.defaultArch;

  if (!raw.supportedArchitectures.includes(resolvedArch)) {
    throw new Error(
      `Architecture "${resolvedArch}" is not supported by profile "${raw.id}"`,
    );
  }

  const archDef = findArch(resolvedArch);
  const kernelCapability = raw.id === 'wsl2' ? null : archDef.kernelCapability;
  const capabilities = dedupeStrings([
    ...raw.capabilities,
    archDef.capabilityTag,
    ...(kernelCapability ? [kernelCapability] : []),
  ]);

  const sysctl: Record<string, string> = {
    ...catalog.baseServerSysctl,
    ...raw.sysctl,
  };

  return {
    id: raw.id,
    name: raw.name,
    description: raw.description,
    headless: raw.headless,
    arch: archDef.id,
    archLabel: archDef.label,
    capabilityTag: archDef.capabilityTag,
    kernelCapability,
    serialConsole: archDef.serialConsole,
    bootloader: raw.bootloader,
    initSystem: raw.initSystem,
    capabilities,
    services: [...raw.services],
    sysctl,
    ...(raw.wslDefaults ? { wslDefaults: raw.wslDefaults } : {}),
  };
}

/**
 * Lists all deduplicated capabilities required to assemble the specified Server Edition target.
 */
export function listRequiredCapabilities(target: ServerTargetInput = 'headless-server'): readonly string[] {
  return getServerProfile(target).capabilities;
}

/**
 * Renders an `/etc/wsl.conf` configuration file adapted from `cachyos-wsl` for Awesome-OS WSL2.
 */
export function renderWslConf(opts: WslConfOptions = {}): string {
  const wslProfile = findRawProfile('wsl2');
  const defaults = wslProfile.wslDefaults;
  if (!defaults) {
    throw new Error('WSL2 defaults missing from edition.json');
  }

  const systemd = opts.systemd ?? defaults.boot.systemd;
  const bootCommand = opts.bootCommand ?? defaults.boot.command;
  const automountEnabled = opts.automountEnabled ?? defaults.automount.enabled;
  const mountFsTab = opts.mountFsTab ?? defaults.automount.mountFsTab;
  const automountRoot = opts.automountRoot ?? defaults.automount.root;
  const automountOptions = opts.automountOptions ?? defaults.automount.options;
  const generateHosts = opts.generateHosts ?? defaults.network.generateHosts;
  const generateResolvConf = opts.generateResolvConf ?? defaults.network.generateResolvConf;
  const hostname = opts.hostname ?? defaults.network.hostname;
  const interopEnabled = opts.interopEnabled ?? defaults.interop.enabled;
  const appendWindowsPath = opts.appendWindowsPath ?? defaults.interop.appendWindowsPath;
  const defaultUser = opts.defaultUser ?? defaults.user.default;

  const lines: string[] = [
    '# Generated by awesome-os/edition-server (WSL2 capability profile)',
    '[boot]',
    `systemd=${systemd ? 'true' : 'false'}`,
  ];
  if (bootCommand.trim().length > 0) {
    lines.push(`command=${bootCommand.trim()}`);
  }

  lines.push(
    '',
    '[automount]',
    `enabled=${automountEnabled ? 'true' : 'false'}`,
    `mountFsTab=${mountFsTab ? 'true' : 'false'}`,
    `root=${automountRoot}`,
    `options="${automountOptions}"`,
    '',
    '[network]',
    `generateHosts=${generateHosts ? 'true' : 'false'}`,
    `generateResolvConf=${generateResolvConf ? 'true' : 'false'}`,
    `hostname=${hostname}`,
    '',
    '[interop]',
    `enabled=${interopEnabled ? 'true' : 'false'}`,
    `appendWindowsPath=${appendWindowsPath ? 'true' : 'false'}`,
    '',
    '[user]',
    `default=${defaultUser}`,
    '',
  );

  return lines.join('\n');
}

function yamlScalar(value: string): string {
  if (/^[a-zA-Z0-9._:/-]+$/.test(value)) {
    return value;
  }
  return JSON.stringify(value);
}

/**
 * Generates deterministic NoCloud / cloud-init seed files (`user-data`, `meta-data`,
 * and `network-config`) for Awesome-OS Cloud VM instances.
 */
export function renderCloudInitSeed(opts: CloudInitSeedOptions = {}): CloudInitSeed {
  const arch = opts.arch ?? 'x86_64_v3';
  const profile = getServerProfile({ profile: 'cloud-vm', arch });
  const requiredCapabilities = dedupeStrings([
    ...profile.capabilities,
    ...(opts.extraCapabilities ?? []),
  ]);

  const hostname = opts.hostname ?? `awesome-cloud-${arch.replaceAll('_', '-')}`;
  const instanceId = opts.instanceId ?? `iid-${hostname}`;
  const username = opts.username ?? 'awesome';
  const timezone = opts.timezone ?? 'UTC';
  const sshAuthorizedKeys = opts.sshAuthorizedKeys ?? [];

  const sysctlLines = Object.entries(profile.sysctl).map(([k, v]) => `${k} = ${v}`);
  const editionDescriptor = JSON.stringify(
    {
      edition: 'edition-server',
      profile: profile.id,
      arch: profile.arch,
      serialConsole: profile.serialConsole,
      capabilities: requiredCapabilities,
    },
    null,
    2,
  );

  const userDataLines: string[] = [
    '#cloud-config',
    `hostname: ${yamlScalar(hostname)}`,
    'manage_etc_hosts: true',
    `timezone: ${yamlScalar(timezone)}`,
    'users:',
    '  - default',
    `  - name: ${yamlScalar(username)}`,
    '    groups: [wheel, systemd-journal]',
    '    shell: /bin/bash',
    '    sudo: "ALL=(ALL) NOPASSWD:ALL"',
  ];

  if (sshAuthorizedKeys.length > 0) {
    userDataLines.push('    ssh_authorized_keys:');
    for (const key of sshAuthorizedKeys) {
      userDataLines.push(`      - ${yamlScalar(key)}`);
    }
  }

  userDataLines.push(
    'write_files:',
    '  - path: /etc/sysctl.d/99-awesome-os-server.conf',
    '    permissions: "0644"',
    '    content: |',
    ...sysctlLines.map((line) => `      ${line}`),
    '  - path: /etc/awesome-os/edition-server.json',
    '    permissions: "0644"',
    '    content: |',
    ...editionDescriptor.split('\n').map((line) => `      ${line}`),
    'runcmd:',
    '  - [sysctl, --system]',
    '  - [systemctl, enable, --now, sshd.service, qemu-guest-agent.service]',
  );

  for (const cmd of opts.runcmd ?? []) {
    userDataLines.push(`  - ${yamlScalar(cmd)}`);
  }
  userDataLines.push('');

  const metaData = [
    `instance-id: ${yamlScalar(instanceId)}`,
    `local-hostname: ${yamlScalar(hostname)}`,
    '',
  ].join('\n');

  const useDhcp = opts.dhcp ?? !opts.staticIpv4;
  const networkLines: string[] = [
    'version: 2',
    'ethernets:',
    '  default-nic:',
    '    match:',
    '      name: "en*"',
  ];

  if (useDhcp) {
    networkLines.push('    dhcp4: true', '    dhcp6: true');
  } else {
    networkLines.push('    dhcp4: false');
    if (opts.staticIpv4) {
      networkLines.push('    addresses:', `      - ${yamlScalar(opts.staticIpv4)}`);
    }
    if (opts.gatewayIpv4) {
      networkLines.push(
        '    routes:',
        '      - to: default',
        `        via: ${yamlScalar(opts.gatewayIpv4)}`,
      );
    }
    if (opts.dnsServers && opts.dnsServers.length > 0) {
      networkLines.push('    nameservers:', '      addresses:');
      for (const dns of opts.dnsServers) {
        networkLines.push(`        - ${yamlScalar(dns)}`);
      }
    }
  }
  networkLines.push('');

  return {
    userData: userDataLines.join('\n'),
    metaData,
    networkConfig: networkLines.join('\n'),
    profile,
    requiredCapabilities,
  };
}
