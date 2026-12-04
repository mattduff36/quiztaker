import { lstatSync } from 'node:fs';
import { isAbsolute, relative } from 'node:path';
import { getAutomationRoot, getHelperHome } from './config.js';

export function isAllowedArtifact(file: string): boolean {
  return [getHelperHome(), getAutomationRoot()].some((root) => {
    const fromRoot = relative(root, file);
    return fromRoot === '' || (!fromRoot.startsWith('..') && !isAbsolute(fromRoot));
  });
}

export function isUploadableArtifact(file: string): boolean {
  // Directory references identify local capture bundles. Only individual files are uploaded.
  return isAllowedArtifact(file) && lstatSync(file, { throwIfNoEntry: false })?.isFile() === true;
}
