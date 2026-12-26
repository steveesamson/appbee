#!/usr/bin/env node
import { runCli } from './tools/migrate-cli.js';

process.exitCode = await runCli(process.argv.slice(2));
