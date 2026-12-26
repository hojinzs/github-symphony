const TOP_LEVEL_COMMANDS = [
  "agent",
  "workflow",
  "setup",
  "doctor",
  "upgrade",
  "project",
  "config",
  "completion",
  "help",
  "version",
  "repo",
] as const;

const GLOBAL_OPTIONS = [
  "--config",
  "--config-dir",
  "--verbose",
  "-v",
  "--json",
  "--no-color",
  "--help",
  "-h",
  "--version",
  "-V",
] as const;

const GLOBAL_OPTIONS_WITH_VALUES = ["--config", "--config-dir"] as const;

const COMMAND_OPTIONS: Record<string, readonly string[]> = {
  agent: ["setup", "enroll", "run", "service", "project"],
  "agent:setup": [
    "--server",
    "--token-stdin",
    "--agent-config",
    ...GLOBAL_OPTIONS,
  ],
  "agent:enroll": [
    "--server",
    "--token-stdin",
    "--agent-config",
    ...GLOBAL_OPTIONS,
  ],
  "agent:run": ["--agent-config", ...GLOBAL_OPTIONS],
  "agent:service": [
    "install",
    "start",
    "stop",
    "restart",
    "status",
    "uninstall",
  ],
  "agent:project": ["add", "list", "remove"],
  completion: ["bash", "zsh", "fish"],
  repo: ["explain"],
  "repo:explain": ["--file", ...GLOBAL_OPTIONS],
  workflow: ["init", "validate", "preview"],
  "workflow:init": [
    "--non-interactive",
    "--project",
    "--output",
    "--skip-skills",
    "--skip-context",
    "--dry-run",
    ...GLOBAL_OPTIONS,
  ],
  "workflow:validate": ["--file", ...GLOBAL_OPTIONS],
  "workflow:preview": ["--file", "--sample", "--attempt", ...GLOBAL_OPTIONS],
  setup: [
    "--non-interactive",
    "--output",
    "--runtime",
    "--skip-skills",
    "--skip-context",
    ...GLOBAL_OPTIONS,
  ],
  doctor: [
    "--project-id",
    "--project",
    "--fix",
    "--smoke",
    "--issue",
    ...GLOBAL_OPTIONS,
  ],
  upgrade: [...GLOBAL_OPTIONS],
  project: ["list", "start", "status", "stop"],
  "project:list": [...GLOBAL_OPTIONS],
  "project:start": [
    "--project-dir",
    "--daemon",
    "-d",
    "--once",
    "--assigned-only",
    "--port",
    "--http",
    "--web",
    "--bind-all",
    "--log-level",
    ...GLOBAL_OPTIONS,
  ],
  "project:status": ["--project-dir", "--watch", "-w", ...GLOBAL_OPTIONS],
  "project:stop": ["--project-dir", "--force", ...GLOBAL_OPTIONS],
  config: ["show", "set", "edit"],
  "config:show": [...GLOBAL_OPTIONS],
  "config:set": [...GLOBAL_OPTIONS],
  "config:edit": [...GLOBAL_OPTIONS],
};

for (const verb of COMMAND_OPTIONS["agent:service"] ?? []) {
  COMMAND_OPTIONS[`agent:service:${verb}`] = [
    "--agent-config",
    ...GLOBAL_OPTIONS,
  ];
}
for (const verb of COMMAND_OPTIONS["agent:project"] ?? []) {
  COMMAND_OPTIONS[`agent:project:${verb}`] = [
    "--agent-config",
    ...GLOBAL_OPTIONS,
  ];
}

function quoteWords(values: readonly string[]): string {
  return values.join(" ");
}

function renderBashCasePatterns(): string {
  return Object.entries(COMMAND_OPTIONS)
    .map(([key, values]) => {
      const [command, ...segments] = key.split(":");
      const subcommand = segments.join(":");
      if (!subcommand) {
        if (command === "completion") {
          return `    completion)\n      COMPREPLY=( $(compgen -W "${quoteWords(values)}" -- "$cur") )\n      return\n      ;;`;
        }
        if (
          command === "workflow" ||
          command === "repo" ||
          command === "project" ||
          command === "config"
        ) {
          return `    ${command})\n      COMPREPLY=( $(compgen -W "${quoteWords(values)}" -- "$cur") )\n      return\n      ;;`;
        }
        return `    ${command})\n      COMPREPLY=( $(compgen -W "${quoteWords(values)}" -- "$cur") )\n      return\n      ;;`;
      }

      return `    ${command}:${subcommand})\n      COMPREPLY=( $(compgen -W "${quoteWords(values)}" -- "$cur") )\n      return\n      ;;`;
    })
    .join("\n");
}

function renderFishLines(): string {
  const lines = GLOBAL_OPTIONS.map((option) =>
    option.startsWith("--")
      ? `complete -c gh-symphony -f -l ${option.slice(2)}`
      : `complete -c gh-symphony -f -s ${option.slice(1)}`
  );

  for (const command of TOP_LEVEL_COMMANDS) {
    lines.push(
      `complete -c gh-symphony -f -n '__fish_use_subcommand' -a '${command}'`
    );
  }

  for (const subcommand of COMMAND_OPTIONS.project ?? []) {
    lines.push(
      `complete -c gh-symphony -f -n '__fish_seen_subcommand_from project; and not __fish_seen_subcommand_from agent' -a '${subcommand}'`
    );
  }

  for (const subcommand of COMMAND_OPTIONS.config ?? []) {
    lines.push(
      `complete -c gh-symphony -f -n '__fish_seen_subcommand_from config' -a '${subcommand}'`
    );
  }

  for (const subcommand of COMMAND_OPTIONS.workflow ?? []) {
    lines.push(
      `complete -c gh-symphony -f -n '__fish_seen_subcommand_from workflow' -a '${subcommand}'`
    );
  }

  lines.push(
    "complete -c gh-symphony -f -n '__fish_seen_subcommand_from repo' -a 'explain'"
  );

  for (const shell of COMMAND_OPTIONS.completion ?? []) {
    lines.push(
      `complete -c gh-symphony -f -n '__fish_seen_subcommand_from completion' -a '${shell}'`
    );
  }

  for (const [context, values] of Object.entries(COMMAND_OPTIONS)) {
    if (context !== "agent" && !context.startsWith("agent:")) continue;
    const tokens = context.split(":");
    const condition = tokens
      .map((token) => `__fish_seen_subcommand_from ${token}`)
      .join("; and ");
    const children = values.filter((value) => !value.startsWith("-"));
    const exclusion = children.length
      ? `; and not __fish_seen_subcommand_from ${children.join(" ")}`
      : "";
    for (const value of values) {
      const argument = value.startsWith("--")
        ? `-l ${value.slice(2)}`
        : value.startsWith("-")
          ? `-s ${value.slice(1)}`
          : `-a '${value}'`;
      lines.push(
        `complete -c gh-symphony -f -n '${condition}${exclusion}' ${argument}`
      );
    }
  }

  return lines.join("\n");
}

export function renderCompletionScript(shell: "bash" | "zsh" | "fish"): string {
  if (shell === "fish") {
    return `${renderFishLines()}\n`;
  }

  const bashFunction = `# shellcheck shell=bash
_gh_symphony_find_context() {
  GH_SYMPHONY_COMMAND=""
  GH_SYMPHONY_SUBCOMMAND=""
  GH_SYMPHONY_AGENT_GROUP=""

  local idx=1
  local token=""
  local expects_value=0

  while (( idx < COMP_CWORD )); do
    token="\${COMP_WORDS[idx]}"

    if (( expects_value )); then
      expects_value=0
      (( idx++ ))
      continue
    fi

    case "\${token}" in
      ${GLOBAL_OPTIONS_WITH_VALUES.map((option) => `${option}`).join("|")})
        expects_value=1
        ;;
      ${GLOBAL_OPTIONS_WITH_VALUES.map((option) => `${option}=*`).join("|")})
        ;;
      ${GLOBAL_OPTIONS.filter((option) => !GLOBAL_OPTIONS_WITH_VALUES.includes(option as "--config" | "--config-dir")).join("|")})
        ;;
      -*)
        ;;
      *)
        if [[ -z "\${GH_SYMPHONY_COMMAND}" ]]; then
          GH_SYMPHONY_COMMAND="\${token}"
        elif [[ -z "\${GH_SYMPHONY_SUBCOMMAND}" ]]; then
          GH_SYMPHONY_SUBCOMMAND="\${token}"
        elif [[ "\${GH_SYMPHONY_COMMAND}" == "agent" && -z "\${GH_SYMPHONY_AGENT_GROUP}" ]]; then
          GH_SYMPHONY_AGENT_GROUP="\${token}"
        fi
        ;;
    esac

    (( idx++ ))
  done
}

_gh_symphony_completion() {
  local cur prev path
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev=""
  if (( COMP_CWORD > 0 )); then
    prev="\${COMP_WORDS[COMP_CWORD-1]}"
  fi

  _gh_symphony_find_context
  path="\${GH_SYMPHONY_COMMAND}"

  if [[ -z "\${path}" ]]; then
    COMPREPLY=( $(compgen -W "${quoteWords(TOP_LEVEL_COMMANDS)} ${quoteWords(GLOBAL_OPTIONS)}" -- "$cur") )
    return
  fi

  if [[ "\${path}" == "agent" || "\${path}" == "workflow" || "\${path}" == "repo" || "\${path}" == "project" || "\${path}" == "config" || "\${path}" == "completion" ]]; then
    if [[ -n "\${GH_SYMPHONY_SUBCOMMAND}" ]]; then
      path="\${path}:\${GH_SYMPHONY_SUBCOMMAND}"
    fi
  fi

  if [[ ( "\${path}" == "agent:service" || "\${path}" == "agent:project" ) && -n "\${GH_SYMPHONY_AGENT_GROUP}" ]]; then
    path="\${path}:\${GH_SYMPHONY_AGENT_GROUP}"
  fi

  case "\${path}" in
${renderBashCasePatterns()}
  esac
}
`;

  if (shell === "zsh") {
    return `autoload -Uz compinit && compinit
autoload -U +X bashcompinit && bashcompinit
${bashFunction}complete -F _gh_symphony_completion gh-symphony
`;
  }

  return `${bashFunction}complete -F _gh_symphony_completion gh-symphony
`;
}
