import { test, run } from 'node:test';
import assert from 'node:assert';
import { glob } from 'node:fs/promises';
import { basename } from 'node:path';

/**
 * Simple test runner using node:test
 * Runs all .test.js files in tests/ directory
 */

const ANSI = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  bold: '\x1b[1m',
};

console.log(`${ANSI.bold}${ANSI.blue}Running tests...${ANSI.reset}\n`);

// Get test files from command line or run all
const testFiles = process.argv.slice(2);

async function runTests() {
  let files;
  
  if (testFiles.length > 0) {
    files = testFiles;
  } else {
    // Run all test files
    files = [];
    const patterns = ['tests/**/*.test.js'];
    for (const pattern of patterns) {
      const matches = await glob(pattern);
      for await (const match of matches) {
        files.push(match);
      }
    }
  }

  if (files.length === 0) {
    console.log(`${ANSI.yellow}No test files found${ANSI.reset}`);
    return;
  }

  console.log(`${ANSI.bold}Test files:${ANSI.reset} ${files.length}\n`);

  // Import all test files
  for (const file of files) {
    try {
      await import(`../${file}`);
    } catch (error) {
      console.error(`${ANSI.red}✗ ${basename(file)}${ANSI.reset}`);
      console.error(`  Error: ${error.message}`);
    }
  }

  // Run tests
  run();
}

runTests();
