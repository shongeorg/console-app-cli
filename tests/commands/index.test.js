import { test } from 'node:test';
import assert from 'node:assert';
import { getCommand, commands, getCommandsInfo } from '../../src/commands/index.js';
import { HelpCommand } from '../../src/commands/HelpCommand.js';
import { CategoriesCommand } from '../../src/commands/CategoriesCommand.js';
import { NotesCommand } from '../../src/commands/NotesCommand.js';
import { CreateNoteCommand } from '../../src/commands/CreateNoteCommand.js';
import { NoteByIdCommand } from '../../src/commands/NoteByIdCommand.js';
import { ExitCommand } from '../../src/commands/ExitCommand.js';
import { CreateCategoryCommand } from '../../src/commands/CreateCategoryCommand.js';
import { DeleteNoteCommand } from '../../src/commands/DeleteNoteCommand.js';
import { UpdateNoteCommand } from '../../src/commands/UpdateNoteCommand.js';
import { ArchiveNoteCommand } from '../../src/commands/ArchiveNoteCommand.js';
import { SearchNotesCommand } from '../../src/commands/SearchNotesCommand.js';
import { StatsCommand } from '../../src/commands/StatsCommand.js';
import { NoteService } from '../../src/services/NoteService.js';
import { CategoryService } from '../../src/services/CategoryService.js';

const READ_STUBS = [
  [NoteService, 'findAll', async () => []],
  [NoteService, 'getStats', async () => ({ total: 0, archived: 0, active: 0, byCategory: {} })],
  [CategoryService, 'getWithNotesCount', async () => []],
];

/** Keep command smoke tests isolated from the database. */
async function withStubbedReads(run) {
  const originals = READ_STUBS.map(([target, key]) => [target, key, target[key]]);
  for (const [target, key, value] of READ_STUBS) target[key] = value;
  try {
    return await run();
  } finally {
    for (const [target, key, value] of originals) target[key] = value;
  }
}

test('commands registry', async () => {
  await test('should have registered commands', () => {
    assert.ok(commands.help);
    assert.ok(commands.categories);
    assert.ok(commands.notes);
    assert.ok(commands.create);
    assert.ok(commands.note);
    assert.ok(commands.exit);
    assert.ok(commands['create-category']);
    assert.ok(commands['delete-note']);
    assert.ok(commands['update-note']);
    assert.ok(commands['archive-note']);
    assert.ok(commands['search-notes']);
    assert.ok(commands.stats);
  });

  await test('getCommand should find by name', () => {
    assert.strictEqual(getCommand('help'), HelpCommand);
    assert.strictEqual(getCommand('categories'), CategoriesCommand);
    assert.strictEqual(getCommand('notes'), NotesCommand);
    assert.strictEqual(getCommand('create'), CreateNoteCommand);
    assert.strictEqual(getCommand('note'), NoteByIdCommand);
    assert.strictEqual(getCommand('exit'), ExitCommand);
    assert.strictEqual(getCommand('create-category'), CreateCategoryCommand);
    assert.strictEqual(getCommand('delete-note'), DeleteNoteCommand);
    assert.strictEqual(getCommand('update-note'), UpdateNoteCommand);
    assert.strictEqual(getCommand('archive-note'), ArchiveNoteCommand);
    assert.strictEqual(getCommand('search-notes'), SearchNotesCommand);
    assert.strictEqual(getCommand('stats'), StatsCommand);
  });

  await test('getCommand should find by alias', () => {
    assert.strictEqual(getCommand('?'), HelpCommand);
    assert.strictEqual(getCommand('h'), HelpCommand);
    assert.strictEqual(getCommand('cats'), CategoriesCommand);
    assert.strictEqual(getCommand('cat'), CategoriesCommand);
    assert.strictEqual(getCommand('n'), NotesCommand);
    assert.strictEqual(getCommand('new'), CreateNoteCommand);
    assert.strictEqual(getCommand('add'), CreateNoteCommand);
    assert.strictEqual(getCommand('quit'), ExitCommand);
    assert.strictEqual(getCommand('q'), ExitCommand);
    assert.strictEqual(getCommand('add-category'), CreateCategoryCommand);
    assert.strictEqual(getCommand('del-note'), DeleteNoteCommand);
    assert.strictEqual(getCommand('edit'), UpdateNoteCommand);
    assert.strictEqual(getCommand('archive'), ArchiveNoteCommand);
    assert.strictEqual(getCommand('search'), SearchNotesCommand);
    assert.strictEqual(getCommand('statistics'), StatsCommand);
  });

  await test('getCommand should return null for unknown command', () => {
    assert.strictEqual(getCommand('unknown'), null);
    assert.strictEqual(getCommand(''), null);
  });

  await test('getCommandsInfo should return array', () => {
    const info = getCommandsInfo();
    assert.ok(Array.isArray(info));
    assert.ok(info.length > 0);
    assert.ok(info[0].name);
    assert.ok(info[0].description);
  });
});

test('HelpCommand', async () => {
  await test('should have correct static properties', () => {
    assert.strictEqual(HelpCommand.name, 'help');
    assert.ok(HelpCommand.description);
    assert.ok(HelpCommand.usage);
    assert.ok(Array.isArray(HelpCommand.aliases));
  });

  await test('should execute without errors', async () => {
    const command = new HelpCommand();
    await assert.doesNotReject(async () => {
      await command.execute();
    });
  });
});

test('CategoriesCommand', async () => {
  await test('should have correct static properties', () => {
    assert.strictEqual(CategoriesCommand.name, 'categories');
    assert.ok(CategoriesCommand.description);
    assert.ok(CategoriesCommand.usage);
  });

  await test('should execute without errors', async () => {
    const command = new CategoriesCommand();
    await assert.doesNotReject(async () => {
      await withStubbedReads(() => command.execute());
    });
  });
});

test('NotesCommand', async () => {
  await test('should have correct static properties', () => {
    assert.strictEqual(NotesCommand.name, 'notes');
    assert.ok(NotesCommand.description);
    assert.ok(NotesCommand.usage);
  });

  await test('should execute without errors', async () => {
    const command = new NotesCommand();
    await assert.doesNotReject(async () => {
      await withStubbedReads(() => command.execute());
    });
  });
});

test('CreateNoteCommand', async () => {
  await test('should have correct static properties', () => {
    assert.strictEqual(CreateNoteCommand.name, 'create');
    assert.ok(CreateNoteCommand.description);
    assert.ok(CreateNoteCommand.usage);
  });

  await test('should show error for missing data', async () => {
    const command = new CreateNoteCommand();
    await assert.doesNotReject(async () => {
      await command.execute();
    });
  });

  await test('should show error for invalid JSON', async () => {
    const command = new CreateNoteCommand();
    await assert.doesNotReject(async () => {
      await command.execute('invalid json');
    });
  });
});

test('NoteByIdCommand', async () => {
  await test('should have correct static properties', () => {
    assert.strictEqual(NoteByIdCommand.name, 'note');
    assert.ok(NoteByIdCommand.description);
    assert.ok(NoteByIdCommand.usage);
  });

  await test('should show error for missing ID', async () => {
    const command = new NoteByIdCommand();
    await assert.doesNotReject(async () => {
      await command.execute();
    });
  });

  await test('should show error for invalid ID', async () => {
    const command = new NoteByIdCommand();
    await assert.doesNotReject(async () => {
      await command.execute('abc');
    });
  });
});

test('ExitCommand', async () => {
  await test('should have correct static properties', () => {
    assert.strictEqual(ExitCommand.name, 'exit');
    assert.ok(ExitCommand.description);
    assert.ok(ExitCommand.usage);
  });
});

test('CreateCategoryCommand', async () => {
  await test('should have correct static properties', () => {
    assert.strictEqual(CreateCategoryCommand.name, 'create-category');
    assert.ok(CreateCategoryCommand.description);
    assert.ok(CreateCategoryCommand.usage);
  });
});

test('DeleteNoteCommand', async () => {
  await test('should have correct static properties', () => {
    assert.strictEqual(DeleteNoteCommand.name, 'delete-note');
    assert.ok(DeleteNoteCommand.description);
    assert.ok(DeleteNoteCommand.usage);
  });
});

test('UpdateNoteCommand', async () => {
  await test('should have correct static properties', () => {
    assert.strictEqual(UpdateNoteCommand.name, 'update-note');
    assert.ok(UpdateNoteCommand.description);
    assert.ok(UpdateNoteCommand.usage);
  });
});

test('ArchiveNoteCommand', async () => {
  await test('should have correct static properties', () => {
    assert.strictEqual(ArchiveNoteCommand.name, 'archive-note');
    assert.ok(ArchiveNoteCommand.description);
    assert.ok(ArchiveNoteCommand.usage);
  });
});

test('SearchNotesCommand', async () => {
  await test('should have correct static properties', () => {
    assert.strictEqual(SearchNotesCommand.name, 'search-notes');
    assert.ok(SearchNotesCommand.description);
    assert.ok(SearchNotesCommand.usage);
  });
});

test('StatsCommand', async () => {
  await test('should have correct static properties', () => {
    assert.strictEqual(StatsCommand.name, 'stats');
    assert.ok(StatsCommand.description);
    assert.ok(StatsCommand.usage);
  });

  await test('should execute without errors', async () => {
    const command = new StatsCommand();
    await assert.doesNotReject(async () => {
      await withStubbedReads(() => command.execute());
    });
  });
});
