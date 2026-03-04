import { dd } from "./utils/dd.js";

const readline = await import("readline");
const { PrismaClient } = await import("@prisma/client");

const prisma = new PrismaClient();

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  prompt: " > ",
});

const commands = {
  help: {
    description: "Show available commands",
    fn() {
      const list = Object.entries(commands).map(([name, cmd]) => ({
        command: name,
        description: cmd.description || "No description",
        usage: cmd.usage || "",
      }));
      dd(list).table();
    },
  },

  categories: {
    description: "List all categories with notes",
    fn: async () => {
      const categories = await prisma.category.findMany({
        include: { notes: true },
      });
      dd(categories).log();
    },
  },

  notes: {
    description: "List all notes with categories",
    fn: async () => {
      const notes = await prisma.note.findMany({
        include: { category: true },
      });
      dd(notes).log();
    },
  },

  note: {
    description: "Get note by ID",
    usage: "note <id>",
    fn: async (id) => {
      if (!id) {
        dd("Please enter an ID").log();
        return;
      }
      if (!Number.isInteger(+id)) {
        dd("ID must be a valid number").log();
        return;
      }
      const note = await prisma.note.findFirst({ where: { id: +id } });
      if (!note) {
        dd("Note not found").log();
      } else {
        dd(note).log();
      }
    },
  },

  create: {
    description: "Create a new note",
    usage: 'create {"title":"...","content":"...","categoryId":1}',
    fn: async (noteData) => {
      if (!noteData) {
        dd("Please provide note data (e.g. title, content, categoryId)").log();
        return;
      }

      let parsedData;
      try {
        parsedData = JSON.parse(noteData);
      } catch (e) {
        dd("Invalid data format. Please provide data in JSON format.").log();
        return;
      }

      const { title, content, categoryId } = parsedData;

      if (!title || !content || !categoryId) {
        dd("Title, content, and categoryId are required").log();
        return;
      }

      if (isNaN(categoryId)) {
        dd("CategoryId must be a valid number").log();
        return;
      }

      try {
        const newNote = await prisma.note.create({
          data: {
            title,
            content,
            categoryId: Number(categoryId),
          },
        });
        dd("Created new note:", newNote).log();
      } catch (error) {
        dd("Error creating note:", error.message).error();
      }
    },
  },

  hello: {
    description: "Say hello",
    fn() {
      dd({ msg: "Hello there!" }).log();
    },
  },

  exit: {
    description: "Exit the application",
    fn() {
      dd("Bye!").log();
      rl.close();
    },
  },
};

console.log("Type 'help' for available commands\n");
rl.prompt();

rl.on("line", async (line) => {
  const [commandName, ...args] = line.split(" ");
  const command = commands[commandName];
  const noteData = args.join(" ");

  if (command) {
    await command.fn(noteData);
  } else {
    dd(
      `Unknown command: ${commandName}. Type "help" for available commands.`,
    ).error();
  }
  rl.prompt();
}).on("close", () => {
  process.exit(0);
});
