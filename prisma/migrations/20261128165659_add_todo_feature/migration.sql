-- CreateTable
CREATE TABLE "Todo" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "estimateMinutes" INTEGER,
    "spentMinutes" INTEGER,
    "dueAt" TIMESTAMP(3),
    "noteId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Todo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TodoLink" (
    "id" SERIAL NOT NULL,
    "fromTodoId" INTEGER NOT NULL,
    "toTodoId" INTEGER NOT NULL,

    CONSTRAINT "TodoLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TodoLink_fromTodoId_toTodoId_key" ON "TodoLink"("fromTodoId", "toTodoId");

-- AddForeignKey
ALTER TABLE "Todo" ADD CONSTRAINT "Todo_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "Note"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TodoLink" ADD CONSTRAINT "TodoLink_fromTodoId_fkey" FOREIGN KEY ("fromTodoId") REFERENCES "Todo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TodoLink" ADD CONSTRAINT "TodoLink_toTodoId_fkey" FOREIGN KEY ("toTodoId") REFERENCES "Todo"("id") ON DELETE CASCADE ON UPDATE CASCADE;
