#!/usr/bin/env node
import { run } from '../cli/main.mjs';
await run(process.argv.slice(2));
