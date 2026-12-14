import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {current} from './common.mjs';

const root=dirname(import.meta.dirname);
await import(pathToFileURL(join(root,'versions',current(root),'apps/local/cli/index.mjs')).href);
