.PHONY: test install dry-run list doctor smoke update-check deps-status deps-check deps-update deps-audit

test:
	./scripts/test.sh

install:
	./install.sh

dry-run:
	./install.sh --dry-run

list:
	./install.sh --list-langs
	./install.sh --list-skills
	./install.sh --list-mcp

doctor:
	python3 scripts/doctor.py

smoke:
	python3 scripts/mcp_smoke.py

update-check:
	python3 scripts/update.py --check

deps-status:
	python3 scripts/deps.py status

deps-check:
	python3 scripts/deps.py check --strict

deps-update:
	python3 scripts/deps.py update

deps-audit:
	python3 scripts/deps.py audit
