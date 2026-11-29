export function formatError(error: unknown, context: string): string {
  const raw = error instanceof Error ? error.message : String(error);
  const safe = raw
    .replace(/postgres(ql)?:\/\/[^\s"']+/gi, "<database-url>")
    .replace(/redis:\/\/[^\s"']+/gi, "<redis-url>")
    .replace(/https?:\/\/[^/\s]+:[^@\s]+@/g, "<credentials>@");
  return `${context}: ${safe}`;
}

export function errorIssues(error: unknown): string[] {
  if (error && typeof error === "object" && "issues" in error) {
    const issues = (error as { issues?: unknown }).issues;
    if (Array.isArray(issues)) {
      return issues.map((issue) => {
        if (issue && typeof issue === "object" && "message" in issue) {
          return String((issue as { message: unknown }).message);
        }
        return String(issue);
      });
    }
  }
  return [formatError(error, "Invalid input")];
}
