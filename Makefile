# Install ./dotfile in ~/.dotfile by symlink, unless it's already done.
# Try -r first since it's nicer, but only works on GNU ln.
$(HOME)/.%: %
	mkdir -p $(@D)
	ln -snf $(PWD)/$< $@

# Install all files added to git:
# files:=$(filter-out Makefile bashrc,$(shell git ls-files))
# You could also set this to all files in the directory:
#files:=$(filter-out Makefile,$(wildcard *))
# Or to an explicit list of files:
files=
files+=bashrc
files+=profile
files+=zshrc
files+=zshenv
files+=gitconfig
files+=glob_git_ignore
files+=tmux.conf
files+=vimrc
files+=ripgreprc

files+=jupyter/jupyter_server_config.py

files+=config/pycodestyle
files+=config/gruvbox_256palette.sh
files+=config/libinput-gestures.conf

files+=config/htop/htoprc

files+=config/jesseduffield/lazygit/config.yml

files+=config/kitty/kitty.conf
files+=config/kitty/gruvbox_dark.conf

files+=config/ghostty/config.ghostty

files+=config/nvim/init.lua
files+=config/nvim/lua/mappings.lua
files+=config/nvim/lua/options.lua
files+=config/nvim/lua/autocmds.lua
files+=config/nvim/lua/chadrc.lua
files+=config/nvim/lua/configs/lazy.lua
files+=config/nvim/lua/configs/conform.lua
files+=config/nvim/lua/plugins/init.lua
files+=config/nvim/lua/configs/lspconfig.lua
files+=config/nvim/after/syntax/fortran.vim
files+=config/nvim/spell/en.utf-8.add

files+=config/opencode/opencode.jsonc
files+=config/opencode/AGENTS.md

files+=config/gh-dash/config.yml

files+=config/herdr/config.toml

# Hammerspoon 2 (macOS): per-display window layouts + Chrome fullscreen fix. layouts.json stays local.
files+=config/Hammerspoon2/init.js

files+=config/systemd/user/ollama.service

files+=claude/settings.json
files+=claude/statusline-command.sh
files+=claude/skills/journal/SKILL.md

# pi coding agent (~/.pi/agent). auth.json, sessions/, install/ stay local.
files+=pi/agent/settings.json
files+=pi/agent/extensions/statusline.ts
files+=pi/agent/extensions/d3-router.ts
files+=pi/agent/extensions/guard.ts
files+=pi/agent/personas

# Claude Code custom agents (claude --agent <name>, or @<name> in a session).
# Built from claude/agents-src/ by claude/agents-src/build.sh; the whole dir is linked.
files+=claude/agents
# peer-review skill: fresh-context review via the `reviewer` agent.
files+=claude/skills/peer-review

# global skills
files+=agents/skills/code-review-skill
files+=claude/skills/code-review-skill
files+=agents/commands/code-review.md
files+=agents/skills/handoff/SKILL.md
files+=agents/skills/vasp-compare-perf/SKILL.md
files+=agents/skills/vasp-compare-perf/vasp-compare-perf.py

# commit skill: single source under agents/, mirrored to BOTH ~/.agents/skills
# (OpenCode et al.) and ~/.claude/skills (Claude Code only scans the latter).
# claude/skills/commit is an in-repo symlink -> ../../agents/skills/commit.
files+=agents/skills/commit
files+=claude/skills/commit
files+=claude/skills/vasp-compare-perf

# vasp-build skill: same dual-mirror pattern as commit.
# claude/skills/vasp-build is an in-repo symlink -> ../../agents/skills/vasp-build.
files+=agents/skills/vasp-build
files+=claude/skills/vasp-build

# vasp-test skill: same dual-mirror pattern.
files+=agents/skills/vasp-test
files+=claude/skills/vasp-test

# vasp-run skill: same dual-mirror pattern. Carries examples/ (slurm job
# templates), which the directory-level symlink brings along.
files+=agents/skills/vasp-run
files+=claude/skills/vasp-run

# transcribe skill: same dual-mirror pattern (WhisperX meeting transcription).
files+=agents/skills/transcribe
files+=claude/skills/transcribe

# obsidian skill: plain-file vault access for Pi/OpenCode (~/.agents/skills) and Claude Code.
files+=agents/skills/obsidian
files+=claude/skills/obsidian

files+=config/ruff/ruff.toml

files+=local/share/fzf/completion.bash
files+=local/share/fzf/key-bindings.bash
files+=local/share/okular/okularpartrc
files+=local/share/okular/part.rc
files+=local/share/okular/shell.rc

files+=vim/colors/gruvbox.vim

# Project-level CLAUDE.md files. These are symlinked into the project checkout
# rather than into $HOME, so they cannot use the $(HOME)/.% pattern rule above.
# Format: <path below $HOME>:<source in this repo>. A target whose parent
# directory does not exist is skipped, so machines without that checkout are
# left alone.
project_docs=git/triqs/CLAUDE.md:claude/projects/triqs.md

all: install

.PHONY: install
install: $(addprefix $(HOME)/.,$(files)) project-docs git-filters

# Repo-local git filters named in .gitattributes (git config is not versioned).
.PHONY: git-filters
git-filters:
	git config filter.claude-settings.clean 'tools/git-claude-settings-clean %f'

.PHONY: project-docs
project-docs:
	@for spec in $(project_docs); do \
	  dst=$(HOME)/$${spec%%:*}; src=$${spec#*:}; dir=$$(dirname $$dst); \
	  if [ -d "$$dir" ]; then \
	    ln -snf $(PWD)/$$src $$dst && echo "linked   $$dst -> $$src"; \
	  else \
	    echo "skipped  $$dst (no $$dir)"; \
	  fi; \
	done

