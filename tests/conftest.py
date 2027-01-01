import json
import shutil
from datetime import UTC, datetime
from pathlib import Path

import pytest

from food_safety.config import ROOT, SourcePolicy
from food_safety.extract import article_text, text_hash
from food_safety.models import Event
from food_safety.storage import dump, envelope
from food_safety.structured_llm import ModelReply

AT = datetime(2026, 1, 3, tzinfo=UTC)
URL = "https://example.org/fixture"


def model_candidate(
    text, area, authority, action, candidate_id="C1", scope="area_operation", name=None
):
    def value(raw):
        return {"raw_value": raw, "evidence_span_ids": ["S1"]}

    return {
        "candidate_id": candidate_id,
        "record_scope": scope,
        "evidence_spans": [{"span_id": "S1", "passage_id": "P001", "original_quote": text}],
        "establishment_name": value(name) if name else None,
        "area": value(area),
        "reported_authority": value(authority),
        "reported_observation": value(text),
        "actions": [value(action)],
        "event_date_expression": None,
        "quantities": [],
        "relationships": [],
    }


def model_payload(*candidates):
    return json.dumps(
        {"completion_status": "complete", "candidates": candidates}, ensure_ascii=False
    )


class FixtureLLM:
    available = True

    def __init__(self, payload):
        self.payload = payload
        self.calls = 0

    def extract(self, document_revision, candidate_schema, task_version, limits):
        self.calls += 1
        return ModelReply(self.payload, "fixture-model", 10, 10)


@pytest.fixture(autouse=True)
def no_live_model_credentials(monkeypatch):
    """Unit tests never consume an accidentally configured hosted-model credential."""
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_MAPS_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_MAPS_BROWSER_KEY", raising=False)
    monkeypatch.delenv("LLM_ENABLED", raising=False)


@pytest.fixture
def puja_clock(monkeypatch):
    """Opt-in clock for the effective-anchor contract, not a suite-wide time freeze."""
    from food_safety.puja import location

    class Clock:
        instant = datetime(2026, 12, 31, 23, 59, 59, tzinfo=UTC)

        @classmethod
        def now(cls, tz):
            return cls.instant.astimezone(tz)

    def set_time(instant):
        Clock.instant = datetime.fromisoformat(instant)
        assert Clock.instant.tzinfo is not None

    monkeypatch.setattr(location, "datetime", Clock)
    return set_time


@pytest.fixture
def edition_puja():
    """Validated synthetic identity with a reviewed move; no live catalog dependency."""
    from food_safety.puja.models import PandalRecord

    evidence = dict(
        source_url=URL,
        source_title="Fixture organizer",
        publisher="Fixture",
        quote="Fixture Puja at New Hall, 17–18 October 2026.",
    )
    anchor = dict(latitude=51.5, longitude=0, coordinate_source=URL, coordinate_precision="venue")
    return PandalRecord.model_validate(
        dict(
            pandal_id="fixture-current",
            name="Fixture Puja",
            area="Fixture area",
            city="London",
            region_id="london",
            country_code="GB",
            admin1="England",
            organizer="Fixture organizer",
            venue="Old Hall",
            address="1 Old Street",
            sources=[evidence],
            last_verified_at=AT,
            **anchor,
            edition=dict(
                year=2026,
                confirmed=True,
                venue_reviewed=True,
                timezone="Europe/London",
                start_date="2026-10-17",
                end_date="2026-10-18",
                reviewed_at=AT,
                evidence=[evidence],
                location=dict(
                    **(anchor | {"latitude": 51.501}),
                    venue="New Hall",
                    address="2 New Street",
                    evidence=[evidence],
                ),
            ),
        )
    )


@pytest.fixture
def fixture_html():
    return (Path(__file__).parent / "fixtures/inspection.html").read_text()


@pytest.fixture
def policy():
    return SourcePolicy(
        name="Synthetic fixture publisher", domain="example.org", tier="A", enabled=True, urls=[URL]
    )


@pytest.fixture
def record(fixture_html):
    title, text = article_text(fixture_html)
    fields = {
        "event_date": "2026-01-02",
        "area": "Example Area",
        "establishment_name": "Example Kitchen",
        "reported_observation": "Example Kitchen was inspected.",
        "reported_action": "Inspectors collected samples.",
    }
    return Event.model_validate(
        {
            "event_id": "WBFS-0123456789ab",
            "is_fixture": True,
            "reported_fact": {
                **fields,
                "evidence": {field: {"source_url": URL, "quote": text} for field in fields},
            },
            "sources": [
                {
                    "source_url": URL,
                    "source_title": title,
                    "source_publisher": "Synthetic fixture publisher",
                    "source_type": "official",
                    "tier": "A",
                    "retrieved_at": AT,
                    "text_sha256": text_hash(text),
                    "evidence_quote": text,
                    "evidence_context": text,
                }
            ],
            "verification_status": "SOURCE VERIFIED",
            "display_summary": (
                "Source reports a source-reported food-safety event involving "
                "Example Kitchen in Example Area."
            ),
            "review": {
                "reviewed_at": AT,
                "reviewer": "fixture-reviewer",
                "note": "Synthetic fixture only",
                "source_context_checked": True,
                "all_fields_supported": True,
            },
            "record_created_at": AT,
            "record_updated_at": AT,
            "history": [{"at": AT, "status": "SOURCE VERIFIED", "note": "Synthetic fixture only"}],
        }
    )


@pytest.fixture
def project(tmp_path):
    for name in ["config", "data"]:
        (tmp_path / name).mkdir()
    for name in ["pipeline.yml", "sources.yml"]:
        shutil.copyfile(ROOT / "config" / name, tmp_path / "config" / name)
    for name in ["events", "pending", "rejected"]:
        dump(tmp_path / "data" / f"{name}.json", envelope([], AT))
    for name in ["schema_version.json", "status.json"]:
        shutil.copyfile(ROOT / "data" / name, tmp_path / "data" / name)
    for path in ROOT.glob("*.md"):
        shutil.copyfile(path, tmp_path / path.name)
    return tmp_path


def enable_policy(project, policy):
    import yaml

    (project / "config/sources.yml").write_text(
        yaml.safe_dump({"sources": [policy.model_dump(mode="json")]})
    )


class FakeFetcher:
    def __init__(self, html):
        self.html = html

    def article(self, url):
        if isinstance(self.html, Exception):
            raise self.html
        return url, self.html


def load(project, name):
    return json.loads((project / "data" / f"{name}.json").read_text())
