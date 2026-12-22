PYTHON ?= python/.venv/Scripts/python.exe
PYTEST ?= python/.venv/Scripts/pytest.exe
RUFF ?= python/.venv/Scripts/ruff.exe

.PHONY: py-setup py-synth py-train py-export py-test py-lint blackout-data blackout-all data train export all

py-setup:
	$(PYTHON) -m pip install -r python/requirements.txt

py-synth:
	cd python && ../$(PYTHON) scripts/make_synthetic_data.py --out data/processed/training_table.parquet --days 40

py-train:
	cd python && ../$(PYTHON) scripts/train_ignition.py --config configs/train_ignition.yaml
	mkdir -p reports/figures
	cp -f python/reports/ignition_metrics.json reports/ignition_metrics.json
	cp -f python/reports/figures/*.png reports/figures/

py-export:
	cd python && ../$(PYTHON) -m fireline_data.export_world --table data/processed/training_table.parquet --model models/ignition_model.joblib --out-dir ../data/export --train-script scripts/train_ignition.py --quality-out ../reports/data_quality.json --source synthetic

py-test:
	$(PYTEST) python/tests -q

py-lint:
	$(RUFF) check python/fireline_data python/tests

blackout-data:
	@if [ ! -d "data/raw/blackout" ]; then echo "ERROR: data/raw/blackout/ is missing. Place the unzipped PS1 Blackout CSVs there before running blackout-data."; exit 1; fi
	$(PYTHON) python/scripts/blackout_data.py --config python/configs/blackout.yaml

blackout-all: blackout-data
	$(PYTHON) python/scripts/fit_spread_model.py
	npm run blackout:orient
	npm run blackout:calibrate
	npm run blackout:obs
	npm run blackout:evaluate
	npm run blackout:diagnostics
	npm run blackout:predict
	npm run blackout:dispatch
	npm run blackout:test

data: py-synth

train: py-train

export: py-export

all: py-synth py-train py-export py-test
	npm run selftest
	npm run evaluate -- 50
	npm run build
