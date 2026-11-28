import { test } from 'node:test';
import assert from 'node:assert';
import { commands, getCommand, findCommandCollisions } from '../../src/commands/index.js';
import { HelpCommand } from '../../src/commands/HelpCommand.js';
import { HistoryCommand } from '../../src/commands/HistoryCommand.js';
import { NotesCommand } from '../../src/commands/NotesCommand.js';
import { NoteByIdCommand } from '../../src/commands/NoteByIdCommand.js';
import { CreateNoteCommand } from '../../src/commands/CreateNoteCommand.js';
import { UpdateNoteCommand } from '../../src/commands/UpdateNoteCommand.js';
import { StatsCommand } from '../../src/commands/StatsCommand.js';

test('command names and aliases', async () => {
  await test('the real registry has no collisions', () => {
    assert.deepStrictEqual(findCommandCollisions(commands), []);
  });

  await test('looks up every command by name', () => {
    for (const [name, CommandClass] of Object.entries(commands)) {
      assert.strictEqual(getCommand(name), CommandClass, `lookup by name: ${name}`);
    }
  });

  await test('looks up every alias by its declared owner', () => {
    for (const [name, CommandClass] of Object.entries(commands)) {
      for (const alias of CommandClass.aliases || []) {
        assert.strictEqual(getCommand(alias), CommandClass, `lookup by alias: ${alias}`);
      }
    }
  });

  await test('previously colliding aliases resolve to one owner', () => {
    assert.strictEqual(getCommand('n'), NotesCommand);
    assert.strictEqual(getCommand('note'), NoteByIdCommand);
    assert.strictEqual(getCommand('h'), HelpCommand);
    assert.strictEqual(getCommand('hist'), HistoryCommand);
    assert.strictEqual(getCommand('?'), HelpCommand);
  });

  await test('resolves other established aliases', () => {
    assert.strictEqual(getCommand('create'), CreateNoteCommand);
    assert.strictEqual(getCommand('new'), CreateNoteCommand);
    assert.strictEqual(getCommand('edit'), UpdateNoteCommand);
    assert.strictEqual(getCommand('stats'), StatsCommand);
    assert.strictEqual(getCommand('info'), StatsCommand);
    assert.strictEqual(getCommand('does-not-exist'), null);
  });

  await test('detects an alias claimed by two commands', () => {
    class First {
      static get aliases() { return ['dup']; }
    }
    class Second {
      static get aliases() { return ['dup']; }
    }

    const collisions = findCommandCollisions({ first: First, second: Second });
    assert.strictEqual(collisions.length, 1);
    assert.match(collisions[0], /"dup"/);
    assert.match(collisions[0], /first/);
    assert.match(collisions[0], /second/);
  });

  await test('detects an alias that shadows another command name', () => {
    class Shadow {
      static get aliases() { return ['stats']; }
    }

    const collisions = findCommandCollisions({ stats: StatsCommand, shadow: Shadow });
    assert.strictEqual(collisions.length, 1);
    assert.match(collisions[0], /"stats"/);
  });

  await test('allows a command alias equal to its own name', () => {
    class SelfAlias {
      static get aliases() { return ['self']; }
    }

    assert.deepStrictEqual(findCommandCollisions({ self: SelfAlias }), []);
  });
});
