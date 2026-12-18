/**
 * @file src/capability.mts
 * @description Awesome-OS Capability entrypoint (`io.github.awesome-os.edition-server`).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getServerProfile,
  listRequiredCapabilities,
  renderCloudInitSeed,
  renderWslConf,
  type CloudInitSeedOptions,
  type ServerTargetInput,
  type WslConfOptions,
} from './index.mts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const capabilityManifest = JSON.parse(
  readFileSync(join(root, 'manifest.json'), 'utf8'),
) as Record<string, unknown>;

export {
  getServerProfile,
  listRequiredCapabilities,
  renderCloudInitSeed,
  renderWslConf,
};

export function createServerEditionCapability() {
  return {
    'edition.profile': (target?: ServerTargetInput) => getServerProfile(target),
    'edition.capabilities': (target?: ServerTargetInput) => listRequiredCapabilities(target),
    'edition.wslConfig': (opts?: WslConfOptions) => renderWslConf(opts),
    'edition.cloudInit': (opts?: CloudInitSeedOptions) => renderCloudInitSeed(opts),
  };
}
