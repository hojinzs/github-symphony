import { readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

// Current templates explicitly forbid the field. Match assignments or
// affirmative instructions, not the field name in migration guidance.
function sendsRetiredField(text: string): boolean {
  return text.split(/\r?\n/).some((line) => {
    if (/\bcomment_body\b["'`]?\s*[:=]/i.test(line)) return true;
    return line
      .split(/[.;]/)
      .some(
        (sentence) =>
          /\b(send|include|pass|submit|provide|add|attach|set|supply|post|use)\b[^.]*\bcomment_body\b/i.test(
            sentence
          ) &&
          !/\b(never|not|don't|without|omit|remove|retired|rejects?|rejected|forbidden)\b/i.test(
            sentence
          )
      );
  });
}

export async function trackerPayloadDiagnostics(
  workflowPath: string,
  markdown?: string
) {
  const root = dirname(workflowPath);
  const paths = [
    workflowPath,
    ...[".agent", ".codex", ".claude"].flatMap((directory) =>
      ["gh-project", "land"].map((skill) =>
        join(root, directory, "skills", skill, "SKILL.md")
      )
    ),
  ];
  const warnings = [];
  for (const path of paths) {
    let text = path === workflowPath ? markdown : undefined;
    if (text === undefined) {
      try {
        if (!(await stat(path)).isFile()) continue;
        text = await readFile(path, "utf8");
      } catch (error) {
        if (
          ["ENOENT", "ENOTDIR"].includes(
            (error as NodeJS.ErrnoException).code ?? ""
          )
        )
          continue;
        throw error;
      }
    }
    if (sendsRetiredField(text)) {
      warnings.push({
        title: "Retired tracker-state field",
        summary: `${path} still instructs workers to send comment_body.`,
        remediation:
          "For CLI 3.x, remove comment_body from the transition request and publish the comment separately after confirmed readback.",
        details: { path },
      });
    }
  }
  return warnings;
}
