import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  getServerProfile,
  listRequiredCapabilities,
  renderCloudInitSeed,
  renderWslConf,
  type ServerArch,
} from '../src/index.mts';
import {
  capabilityManifest,
  createServerEditionCapability,
} from '../src/capability.mts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('getServerProfile resolves Headless Server, Cloud VM (all 4 arch tiers), and WSL2 profiles', () => {
  const headless = getServerProfile('server');
  assert.equal(headless.id, 'headless-server');
  assert.equal(headless.headless, true);
  assert.equal(headless.arch, 'x86_64_v3');
  assert.equal(headless.sysctl['net.ipv4.tcp_congestion_control'], 'bbr');
  assert.equal(headless.sysctl['vm.swappiness'], '10');
  assert.equal(headless.sysctl['kernel.sched_autogroup_enabled'], '0');
  assert.ok(headless.capabilities.includes('cap.boot.ttfx'));
  assert.ok(headless.capabilities.includes('cap.net.openssh'));
  assert.ok(headless.capabilities.includes('cap.kernel.linux-server-v3'));

  const archExpectations: ReadonlyArray<{
    readonly arch: ServerArch;
    readonly capabilityTag: string;
    readonly kernelCapability: string;
    readonly serialConsole: string;
  }> = [
    {
      arch: 'x86_64',
      capabilityTag: 'cap.cpu.x86_64',
      kernelCapability: 'cap.kernel.linux-server',
      serialConsole: 'ttyS0,115200n8',
    },
    {
      arch: 'x86_64_v3',
      capabilityTag: 'cap.cpu.x86_64_v3',
      kernelCapability: 'cap.kernel.linux-server-v3',
      serialConsole: 'ttyS0,115200n8',
    },
    {
      arch: 'znver4',
      capabilityTag: 'cap.cpu.znver4',
      kernelCapability: 'cap.kernel.linux-server-znver4',
      serialConsole: 'ttyS0,115200n8',
    },
    {
      arch: 'aarch64',
      capabilityTag: 'cap.cpu.aarch64',
      kernelCapability: 'cap.kernel.linux-server-aarch64',
      serialConsole: 'ttyAMA0,115200n8',
    },
  ];

  for (const expected of archExpectations) {
    const cloud = getServerProfile(`cloud-vm:${expected.arch}`);
    assert.equal(cloud.id, 'cloud-vm');
    assert.equal(cloud.arch, expected.arch);
    assert.equal(cloud.capabilityTag, expected.capabilityTag);
    assert.equal(cloud.kernelCapability, expected.kernelCapability);
    assert.equal(cloud.serialConsole, expected.serialConsole);
    assert.ok(cloud.capabilities.includes('cap.cloud.init'));
    assert.ok(cloud.capabilities.includes('cap.vm.virtio-net'));
    assert.ok(cloud.capabilities.includes(expected.capabilityTag));
    assert.ok(cloud.capabilities.includes(expected.kernelCapability));
  }

  const wsl = getServerProfile('wsl2');
  assert.equal(wsl.id, 'wsl2');
  assert.equal(wsl.bootloader, 'wsl-host');
  assert.equal(wsl.kernelCapability, null);
  assert.ok(wsl.capabilities.includes('cap.wsl.systemd'));
  assert.ok(wsl.capabilities.includes('cap.wsl.interop'));
  assert.ok(!wsl.capabilities.some((c) => c.startsWith('cap.kernel.')));
});

test('listRequiredCapabilities returns deduplicated capabilities and rejects unknown targets', () => {
  const znver4Caps = listRequiredCapabilities('cloud-vm-znver4');
  assert.equal(new Set(znver4Caps).size, znver4Caps.length);
  assert.ok(znver4Caps.includes('cap.cpu.znver4'));
  assert.ok(znver4Caps.includes('cap.kernel.linux-server-znver4'));
  assert.ok(znver4Caps.includes('cap.cloud.init'));

  const wslCaps = listRequiredCapabilities({ profile: 'wsl', arch: 'aarch64' });
  assert.ok(wslCaps.includes('cap.cpu.aarch64'));
  assert.ok(wslCaps.includes('cap.wsl.interop'));

  assert.throws(() => getServerProfile('nonexistent-edition'), /Unknown server edition profile/);
  assert.throws(() => getServerProfile('cloud-vm:mips64'), /Unsupported server architecture/);
});

test('renderWslConf produces valid cachyos-wsl adapted /etc/wsl.conf with defaults and overrides', () => {
  const defaultConf = renderWslConf();
  assert.match(defaultConf, /^\[boot\]$/m);
  assert.match(defaultConf, /^systemd=true$/m);
  assert.match(defaultConf, /^\[automount\]$/m);
  assert.match(defaultConf, /^options="metadata,umask=22,fmask=11"$/m);
  assert.match(defaultConf, /^\[network\]$/m);
  assert.match(defaultConf, /^hostname=awesome-os-wsl$/m);
  assert.match(defaultConf, /^\[interop\]$/m);
  assert.match(defaultConf, /^appendWindowsPath=true$/m);
  assert.match(defaultConf, /^\[user\]$/m);
  assert.match(defaultConf, /^default=awesome$/m);

  const customConf = renderWslConf({
    hostname: 'dev-box',
    defaultUser: 'ops',
    appendWindowsPath: false,
    bootCommand: '/usr/local/bin/init-wsl.sh',
  });
  assert.match(customConf, /^hostname=dev-box$/m);
  assert.match(customConf, /^default=ops$/m);
  assert.match(customConf, /^appendWindowsPath=false$/m);
  assert.match(customConf, /^command=\/usr\/local\/bin\/init-wsl\.sh$/m);
});

test('renderCloudInitSeed generates #cloud-config user-data, meta-data, and network-config', () => {
  const dhcpSeed = renderCloudInitSeed({
    hostname: 'edge-node-01',
    arch: 'znver4',
    username: 'deployer',
    sshAuthorizedKeys: ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKey deployer@awesome'],
    extraCapabilities: ['cap.runtime.containerd'],
  });

  assert.ok(dhcpSeed.userData.startsWith('#cloud-config\n'));
  assert.match(dhcpSeed.userData, /^hostname: edge-node-01$/m);
  assert.match(dhcpSeed.userData, /name: deployer/);
  assert.match(dhcpSeed.userData, /ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKey/);
  assert.match(dhcpSeed.userData, /\/etc\/sysctl\.d\/99-awesome-os-server\.conf/);
  assert.match(dhcpSeed.userData, /net\.ipv4\.tcp_congestion_control = bbr/);
  assert.match(dhcpSeed.userData, /cap\.runtime\.containerd/);
  assert.match(dhcpSeed.metaData, /^instance-id: iid-edge-node-01$/m);
  assert.match(dhcpSeed.metaData, /^local-hostname: edge-node-01$/m);
  assert.match(dhcpSeed.networkConfig, /^version: 2$/m);
  assert.match(dhcpSeed.networkConfig, /dhcp4: true/);
  assert.equal(dhcpSeed.profile.arch, 'znver4');
  assert.ok(dhcpSeed.requiredCapabilities.includes('cap.runtime.containerd'));

  const staticSeed = renderCloudInitSeed({
    hostname: 'arm-node-01',
    arch: 'aarch64',
    dhcp: false,
    staticIpv4: '10.20.0.15/24',
    gatewayIpv4: '10.20.0.1',
    dnsServers: ['1.1.1.1', '9.9.9.9'],
    runcmd: ['echo ready'],
  });
  assert.match(staticSeed.networkConfig, /dhcp4: false/);
  assert.match(staticSeed.networkConfig, /10\.20\.0\.15\/24/);
  assert.match(staticSeed.networkConfig, /via: 10\.20\.0\.1/);
  assert.match(staticSeed.networkConfig, /1\.1\.1\.1/);
  assert.match(staticSeed.userData, /"echo ready"/);
});

test('Capability manifest, runtime entrypoint, and prebuilt/manifest conform to SemVer-Triplet Algebra', () => {
  assert.equal(capabilityManifest.id, 'io.github.awesome-os.edition-server');
  assert.equal(capabilityManifest.license, 'Apache-2.0');
  assert.equal(capabilityManifest.isolation, 'section');
  assert.deepEqual(capabilityManifest.kinds, ['service']);
  assert.deepEqual(capabilityManifest.osCaps, ['PROACTOR_NATIVE_IO', 'PROCESS_JOB_TREE']);
  assert.deepEqual(capabilityManifest.provides, [
    'edition.profile',
    'edition.capabilities',
    'edition.wslConfig',
    'edition.cloudInit',
  ]);
  assert.match(
    String(capabilityManifest.version),
    /^0\.0\.0-t[a-f0-9]{8}\.[a-f0-9]{8}\.[a-f0-9]{8}\.0$/,
  );

  const cap = createServerEditionCapability();
  assert.equal(cap['edition.profile']('cloud-vm:aarch64').arch, 'aarch64');
  assert.deepEqual(
    cap['edition.capabilities']('wsl2'),
    listRequiredCapabilities('wsl2'),
  );
  assert.equal(cap['edition.wslConfig'](), renderWslConf());
  assert.equal(
    cap['edition.cloudInit']({ hostname: 'verify-01' }).metaData,
    renderCloudInitSeed({ hostname: 'verify-01' }).metaData,
  );

  const prebuiltText = readFileSync(join(root, 'prebuilt', 'manifest'), 'utf8');
  assert.match(prebuiltText, /^abi=[a-f0-9]{8}$/m);
  assert.match(prebuiltText, /^signature=[a-f0-9]{8}$/m);
  assert.match(prebuiltText, /^impl=[a-f0-9]{8}$/m);
});
