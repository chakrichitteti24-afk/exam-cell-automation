from concurrent.futures import ThreadPoolExecutor
import os
import sys
from unittest.mock import patch
from fastapi.testclient import TestClient
from starlette.requests import Request

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.core import cache as cache_mod
from app.core import resilience as res_mod
from app.core.config import settings
from app.main import app

client = TestClient(app)


def _make_request(headers=None, client_host="10.0.0.5"):
    raw_headers = [(k.lower().encode(), v.encode()) for k, v in (headers or {}).items()]
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/v1/exams/",
        "headers": raw_headers,
        "client": (client_host, 12345),
    }
    return Request(scope)


def test_readiness_endpoint_reports_db_and_inflight():
    res = client.get("/ready")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ready"
    assert body["database"] == "ok"
    assert "redis" in body
    assert isinstance(body["inflight_requests"], int)


def test_client_ip_extraction_behind_load_balancer():
    req1 = _make_request({"X-Real-IP": "203.0.113.42", "X-Forwarded-For": "198.51.100.1, 10.0.0.2"})
    assert res_mod.get_client_ip(req1) == "203.0.113.42"

    req2 = _make_request({"X-Real-IP": "not-an-ip", "X-Forwarded-For": "198.51.100.7, 10.0.0.2"})
    assert res_mod.get_client_ip(req2) == "198.51.100.7"

    req3 = _make_request({}, client_host="192.0.2.99")
    assert res_mod.get_client_ip(req3) == "192.0.2.99"


def test_overload_shedding_returns_503_while_probes_stay_up():
    with patch("app.main.try_acquire_request_slot", return_value=(False, 250)):
        shed = client.get("/api/v1/exams/")
        assert shed.status_code == 503
        assert shed.headers.get("Retry-After") == "2"

        # Health & readiness probes bypass load shedding so LB can still inspect node state
        health = client.get("/health")
        assert health.status_code == 200
        ready = client.get("/ready")
        assert ready.status_code == 200


def test_global_rate_limit_isolates_per_ip():
    res_mod._IP_WINDOWS.clear()
    with patch.object(settings, "API_RATE_LIMIT_PER_MINUTE", 30):
        for _ in range(30):
            allowed, retry = res_mod.check_global_api_rate_limit("203.0.113.10", bypass_test=False)
            assert allowed is True
            assert retry == 0

        blocked, retry_after = res_mod.check_global_api_rate_limit("203.0.113.10", bypass_test=False)
        assert blocked is False
        assert retry_after >= 1

        # A different user IP is unaffected
        other_allowed, _ = res_mod.check_global_api_rate_limit("203.0.113.11", bypass_test=False)
        assert other_allowed is True
    res_mod._IP_WINDOWS.clear()


class _FakeRedis:
    def __init__(self):
        self.kv = {}

    def mget(self, keys):
        return [self.kv.get(k) for k in keys]

    def get(self, key):
        return self.kv.get(key)

    def setex(self, key, ttl, value):
        self.kv[key] = value

    def pipeline(self, transaction=False):
        return _FakePipeline(self)


class _FakePipeline:
    def __init__(self, parent):
        self.parent = parent
        self.ops = []

    def incr(self, key):
        self.ops.append(("incr", key))

    def execute(self):
        out = []
        for op, key in self.ops:
            if op == "incr":
                val = int(self.parent.kv.get(key, "0")) + 1
                self.parent.kv[key] = str(val)
                out.append(val)
        return out


def test_shared_redis_cache_epoch_invalidation_and_fallback():
    fake_redis = _FakeRedis()
    with patch.object(cache_mod, "is_remote_cache_enabled", return_value=True), \
         patch.object(cache_mod, "get_redis_client", return_value=fake_redis):
        cache_mod.ttl_set("read:exams:list", [{"id": 1}], ttl_seconds=15.0)
        hit, val = cache_mod.ttl_get("read:exams:list")
        assert hit is True
        assert val == [{"id": 1}]

        # O(1) epoch invalidation invalidates read:exams:* without SCAN
        cache_mod.invalidate_cache("read:exams:")
        hit_after, _ = cache_mod.ttl_get("read:exams:list")
        assert hit_after is False


def test_concurrent_burst_requests_do_not_crash():
    def _hit():
        r = client.get("/ready")
        return r.status_code

    with ThreadPoolExecutor(max_workers=20) as pool:
        results = list(pool.map(lambda _: _hit(), range(60)))

    assert all(code == 200 for code in results)
