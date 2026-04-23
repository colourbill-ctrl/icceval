/**
 * icceval WASM wrapper — round-trip evaluation of a single ICC profile.
 *
 * Exposes one embind function:
 *   roundTripProfile(Uint8Array bytes, int intent, int gran, bool useMpe)
 *     → string (JSON)
 *
 * Mirrors iccDEV/Tools/CmdLine/IccRoundTrip/iccRoundTrip.cpp but keeps
 * everything in memory: bytes → OpenIccProfile(pMem, nSize) →
 * CIccMinMaxEval + CIccPRMG → JSON. No MEMFS hop and no libxml2/libjson
 * dependency (nlohmann is used host-side but isn't mandatory here — we
 * could hand-build the JSON; nlohmann just keeps the shape obvious).
 *
 * Throws std::runtime_error on failure; getExceptionMessage() (exported
 * via EXPORTED_RUNTIME_METHODS) lets JS unwrap what() to a real Error.
 */

#include "IccCmm.h"
#include "IccEval.h"
#include "IccPrmg.h"
#include "IccProfile.h"
#include "IccUtil.h"
#include "IccProfLibVer.h"

#include <nlohmann/json.hpp>
#include <emscripten/bind.h>
#include <emscripten/val.h>

#include <cmath>
#include <cstdint>
#include <cstring>
#include <stdexcept>
#include <string>
#include <vector>

using json = nlohmann::ordered_json;

// ── Input size / parameter caps ─────────────────────────────────────────────
// Size cap: reject pathological multi-GB "profiles" before the wasm heap
// copy. 16 MB is generous — real ICC profiles top out around 2 MB, and
// even iccMAX spectral profiles fit well under this.
static constexpr std::size_t kMaxIccBytes = 16ULL * 1024 * 1024;

// Granularity cap: CIccEvalCompare samples a gran^3 grid per channel. At
// gran=64 on a 4-channel CMYK profile that's 64^3 × 4 ≈ 1 M ops per pass;
// at gran=255 it's ~66 M ops. We cap at 64 to keep a single Evaluate click
// from locking the main thread on a complex profile. The library default
// is 17 (gran=0 → library picks default).
static constexpr int kMaxGran = 64;

namespace {

// Collects the same min / mean / max ΔE stats as CIccMinMaxEval in the
// upstream CLI. We inherit from CIccEvalCompare and implement Compare() —
// the base runs through the sampled device grid and calls back here for
// each pixel's (deviceLab, lab1, lab2) triple.
class MinMaxEval : public CIccEvalCompare {
 public:
  MinMaxEval() = default;

  void Compare(icFloatNumber* /*pixel*/, icFloatNumber* deviceLab,
               icFloatNumber* lab1, icFloatNumber* lab2) override {
    const icFloatNumber de1 = icDeltaE(deviceLab, lab1);
    const icFloatNumber de2 = icDeltaE(lab1, lab2);

    if (de1 < minDE1) minDE1 = de1;
    if (de1 > maxDE1) { maxDE1 = de1; std::memcpy(maxLab1, deviceLab, sizeof(maxLab1)); }
    if (de2 < minDE2) minDE2 = de2;
    if (de2 > maxDE2) { maxDE2 = de2; std::memcpy(maxLab2, deviceLab, sizeof(maxLab2)); }

    sum1 += de1; ++n1;
    sum2 += de2; ++n2;
  }

  icFloatNumber MeanDE1() const { return n1 ? sum1 / static_cast<icFloatNumber>(n1) : 0; }
  icFloatNumber MeanDE2() const { return n2 ? sum2 / static_cast<icFloatNumber>(n2) : 0; }

  icFloatNumber minDE1 = 10000, minDE2 = 10000;
  icFloatNumber maxDE1 = -1,    maxDE2 = -1;
  icFloatNumber maxLab1[3]{}, maxLab2[3]{};

 private:
  icFloatNumber sum1 = 0, sum2 = 0;
  std::uint32_t n1 = 0, n2 = 0;
};

json labArray(const icFloatNumber lab[3]) {
  return json::array({lab[0], lab[1], lab[2]});
}

std::string hexProfileId(const icProfileID& id) {
  char buf[33];
  for (int i = 0; i < 16; ++i) std::snprintf(buf + i * 2, 3, "%02x", id.ID8[i]);
  return std::string(buf);
}

bool isZeroId(const icProfileID& id) {
  for (int i = 0; i < 16; ++i) if (id.ID8[i]) return false;
  return true;
}

} // namespace

static std::string roundTripProfile(emscripten::val bytesVal, int intent,
                                    int gran, bool useMpe) {
  // Sanity-check the user-supplied knobs before we burn CPU.
  if (intent < 0 || intent > 3) {
    throw std::runtime_error("intent must be 0..3 (perceptual/relative/saturation/absolute)");
  }
  if (gran < 0 || gran > kMaxGran) {
    throw std::runtime_error("gran must be 0.." + std::to_string(kMaxGran));
  }

  // Size gate before convertJSArrayToNumberVector — the full copy into
  // wasm heap happens there, so reject oversized inputs first.
  const std::size_t inLen = bytesVal["length"].as<std::size_t>();
  if (inLen < 128) {
    throw std::runtime_error("profile bytes too small to be an ICC profile");
  }
  if (inLen > kMaxIccBytes) {
    throw std::runtime_error("ICC profile exceeds " + std::to_string(kMaxIccBytes / (1024 * 1024)) + " MB limit");
  }

  auto bytes = emscripten::convertJSArrayToNumberVector<std::uint8_t>(bytesVal);

  // OpenIccProfile(pMem, nSize) keeps its own reference to the buffer for
  // the life of the returned object, so we keep `bytes` in scope until the
  // CIccProfile is destroyed (after both evaluations).
  CIccProfile* pProfile = OpenIccProfile(
      bytes.data(), static_cast<icUInt32Number>(bytes.size()));
  if (!pProfile) {
    throw std::runtime_error("failed to parse ICC profile");
  }

  icRenderingIntent nIntent = static_cast<icRenderingIntent>(intent);
  icUInt8Number     nGran   = static_cast<icUInt8Number>(gran);

  MinMaxEval eval;
  icStatusCMM stat = eval.EvaluateProfile(
      pProfile, nGran, nIntent, icInterpLinear, useMpe);
  if (stat != icCmmStatOk) {
    delete pProfile;
    throw std::runtime_error("round-trip evaluation failed (CMM error " + std::to_string(stat) + ")");
  }

  // PRMG uses its own CMM pipeline internally — pass the profile pointer
  // directly, same shape as the CLI.
  CIccPRMG prmg;
  stat = prmg.EvaluateProfile(pProfile, nIntent, icInterpLinear, useMpe);
  if (stat != icCmmStatOk) {
    delete pProfile;
    throw std::runtime_error("PRMG analysis failed (CMM error " + std::to_string(stat) + ")");
  }

  CIccInfo info;
  const icHeader& hdr = pProfile->m_Header;

  json result;
  result["libraryVersion"] = ICCPROFLIBVER;
  result["profile"] = {
    {"sizeBytes",  static_cast<std::uint32_t>(hdr.size)},
    {"profileId",  isZeroId(hdr.profileID) ? std::string() : hexProfileId(hdr.profileID)},
  };
  result["params"] = {
    {"intent",     info.GetRenderingIntentName(nIntent)},
    {"intentCode", intent},
    {"gran",       gran},                       // 0 = library default
    {"useMpe",     useMpe},
  };
  result["gamut"] = prmg.m_bPrmgImplied
      ? "Perceptual Reference Medium Gamut" : "Not Specified";
  result["roundTrip1"] = {
    {"minDE",  eval.minDE1},
    {"meanDE", eval.MeanDE1()},
    {"maxDE",  eval.maxDE1},
    {"maxLab", labArray(eval.maxLab1)},
  };
  result["roundTrip2"] = {
    {"minDE",  eval.minDE2},
    {"meanDE", eval.MeanDE2()},
    {"maxDE",  eval.maxDE2},
    {"maxLab", labArray(eval.maxLab2)},
  };
  result["prmg"] = {
    {"total", prmg.m_nTotal},
    {"de1",   prmg.m_nDE1},
    {"de2",   prmg.m_nDE2},
    {"de3",   prmg.m_nDE3},
    {"de5",   prmg.m_nDE5},
    {"de10",  prmg.m_nDE10},
  };

  delete pProfile;
  return result.dump();
}

EMSCRIPTEN_BINDINGS(icceval) {
  emscripten::function("roundTripProfile", &roundTripProfile);
}
