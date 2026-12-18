// ============================================================================
//  ONDA Ambient Generator — plugin VST3 (efeito gerador, 0 entradas, 2 saídas)
//  A cama sonora sai do núcleo nativo ONDA (Rust): o plugin apenas o chama,
//  faz crossfade entre camas e aplica ganho/brilho/grave/mix.
//  Parâmetros automatizáveis: Som, Semente, Duração, Afinação, Ganho, Pan,
//  Reverb, Brilho, Grave, Crossfade, Mix, Bypass.
// ============================================================================
#include "public.sdk/source/vst/vstaudioeffect.h"
#include "public.sdk/source/vst/vsteditcontroller.h"
#include "public.sdk/source/main/pluginfactory_constexpr.h"
#include "pluginterfaces/vst/ivstparameterchanges.h"
#include "pluginterfaces/base/ibstream.h"
#include "base/source/fstreamer.h"
#include "pluginterfaces/base/ustring.h"

#include <atomic>
#include <cmath>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

extern "C" {
struct OndaOpts {
    float sr;
    float duration;
    unsigned int seed;
    float pitch;
    float gain;
    float pan;
    float reverb;
    float reverb_seconds;
    int normalize;
    int fast;
};
struct OndaAudio {
    float* data; // intercalado L,R,L,R…
    int frames;
    float sr;
};
OndaAudio* onda_render(const char* id, const OndaOpts* opts);
void onda_free_audio(OndaAudio* a);
}

using namespace Steinberg;
using namespace Steinberg::Vst;

namespace Onda {

static constexpr int kNumPresets = 29;
static const char* kPresetIds[kNumPresets] = {
    "beach", "night", "rain", "waterfall", "fire", "wind-gust",
    "wave-break", "foam-hiss", "bird-call", "gull-cry", "drip", "bubbles",
    "splash", "droplet", "hinge-creak", "robot", "footstep", "ui-click",
    "door-creak", "door-slam", "door-knock", "wood-thud", "metal-click",
    "explosion", "punch", "glass-shatter", "bell", "metal-chain", "laser",
};
static const char* kPresetNames[kNumPresets] = {
    "Praia", "Noite", "Chuva", "Cachoeira", "Fogueira", "Vento",
    "Onda quebrando", "Espuma", "Pássaro", "Gaivota", "Gotejando", "Bolhas",
    "Respingo", "Gota", "Dobradiça", "Robô", "Passo", "Clique UI",
    "Porta rangendo", "Porta batendo", "Batidas", "Baque de madeira", "Trava metálica",
    "Explosão", "Soco", "Vidro", "Sino", "Corrente", "Laser",
};

enum : ParamID { kSound = 0, kSeed, kDuration, kPitch, kGain, kPan, kReverb, kBright, kLow, kCrossfade, kMix, kBypass, kParamsCount };
static const char* kParamTitles[kParamsCount] = {
    "Som", "Semente", "Duracao", "Afinacao", "Ganho", "Panorama",
    "Reverb", "Brilho", "Grave", "Crossfade", "Mix", "Bypass",
};

static constexpr TUID OndaProcessorUID_tuid = INLINE_UID(0x4F4E4441, 0x20202020, 0x4F6E6461, 0x416D6269);
static constexpr TUID OndaControllerUID_tuid = INLINE_UID(0x4F4E4441, 0x20202020, 0x4F6E6461, 0x4374726C);

static inline void toStr128(const std::string& s, String128 out) {
    Steinberg::UString(out, 128).fromAscii(s.c_str());
}
static inline void toStr128(const char* s, String128 out) {
    Steinberg::UString(out, 128).fromAscii(s);
}

static inline float clampf(float v, float a, float b) { return v < a ? a : (v > b ? b : v); }
static inline int sndIndex(float v) {
    int i = (int)std::lround(v * (kNumPresets - 1));
    return i < 0 ? 0 : (i >= kNumPresets ? kNumPresets - 1 : i);
}

// ═══════════════════════════════ Controller ═══════════════════════════════
class OndaController : public EditController {
public:
    static FUnknown* createInstance(void*) { return (IEditController*)new OndaController(); }

    tresult PLUGIN_API initialize(FUnknown* context) override {
        tresult r = EditController::initialize(context);
        if (r != kResultTrue) return r;
        addParam(kSound, 0.0f, ParameterInfo::kCanAutomate | ParameterInfo::kIsList);
        addParam(kSeed, 0.2f, ParameterInfo::kCanAutomate);
        addParam(kDuration, 0.5f, ParameterInfo::kCanAutomate);
        addParam(kPitch, 0.5f, ParameterInfo::kCanAutomate);
        addParam(kGain, 0.75f, ParameterInfo::kCanAutomate);
        addParam(kPan, 0.5f, ParameterInfo::kCanAutomate);
        addParam(kReverb, 0.35f, ParameterInfo::kCanAutomate);
        addParam(kBright, 0.5f, ParameterInfo::kCanAutomate);
        addParam(kLow, 0.5f, ParameterInfo::kCanAutomate);
        addParam(kCrossfade, 0.35f, ParameterInfo::kCanAutomate);
        addParam(kMix, 1.0f, ParameterInfo::kCanAutomate);
        addParam(kBypass, 0.0f, ParameterInfo::kCanAutomate | ParameterInfo::kIsBypass);
        return kResultTrue;
    }

    void addParam(ParamID id, float def, int32 flags) {
        String128 title;
        toStr128(kParamTitles[id], title);
        parameters.addParameter(title, nullptr, 0, (ParamValue)def, flags, id);
    }

    tresult PLUGIN_API getParamStringByValue(ParamID tag, ParamValue v, String128 string) override {
        if (tag == kSound) { toStr128(kPresetNames[sndIndex((float)v)], string); return kResultTrue; }
        if (tag == kSeed) { toStr128(std::to_string(1 + (int)std::lround(v * 999)).c_str(), string); return kResultTrue; }
        if (tag == kDuration) { char b[32]; snprintf(b, sizeof(b), "%d s", (int)std::lround(6 + v * 54)); toStr128(b, string); return kResultTrue; }
        if (tag == kPitch) { char b[32]; snprintf(b, sizeof(b), "%.2fx", 0.5 + v * 1.5); toStr128(b, string); return kResultTrue; }
        if (tag == kGain || tag == kMix) { char b[32]; snprintf(b, sizeof(b), "%d %%", (int)std::lround(v * 100)); toStr128(b, string); return kResultTrue; }
        return EditController::getParamStringByValue(tag, v, string);
    }

    tresult PLUGIN_API setComponentState(IBStream* state) override {
        if (!state) return kResultFalse;
        IBStreamer s(state, kLittleEndian);
        int32 n = 0;
        if (!s.readInt32(n)) return kResultFalse;
        for (int32 i = 0; i < n && i < kParamsCount; i++) {
            float v = 0;
            if (!s.readFloat(v)) break;
            setParamNormalized((ParamID)i, (ParamValue)v);
        }
        return kResultOk;
    }

    tresult PLUGIN_API getParamValueByString(ParamID tag, TChar* string, ParamValue& v) override {
        std::string s;
        { char buf[128]; Steinberg::UString(string, 128).toAscii(buf, 128); s = buf; }
        if (tag == kSound) {
            for (int i = 0; i < kNumPresets; i++) {
                if (s == kPresetIds[i] || s == kPresetNames[i]) { v = (ParamValue)i / (kNumPresets - 1); return kResultTrue; }
            }
            return kResultFalse;
        }
        return EditController::getParamValueByString(tag, string, v);
    }

    OBJ_METHODS(OndaController, EditController)
};

// ═══════════════════════════════ Processor ═══════════════════════════════
struct Lev {
    OndaAudio* a = nullptr;
    int frames = 0;
    ~Lev() { if (a) onda_free_audio(a); }
    inline float L(double pos) const {
        int i = (int)pos; int i0 = i % frames, i1 = (i + 1) % frames; float f = (float)(pos - i);
        float x = a->data[i0 * 2], y = a->data[i1 * 2]; return x + (y - x) * f;
    }
    inline float R(double pos) const {
        int i = (int)pos; int i0 = i % frames, i1 = (i + 1) % frames; float f = (float)(pos - i);
        float x = a->data[i0 * 2 + 1], y = a->data[i1 * 2 + 1]; return x + (y - x) * f;
    }
};

class OndaProcessor : public AudioEffect {
public:
    static FUnknown* createInstance(void*) { return (IAudioProcessor*)new OndaProcessor(); }
    OndaProcessor() { setControllerClass(FUID::fromTUID(OndaControllerUID_tuid)); }
    ~OndaProcessor() override {
        if (worker.joinable()) {
            if (worker.get_id() != std::this_thread::get_id()) worker.join();
            else worker.detach();
        }
    }

    tresult PLUGIN_API initialize(FUnknown* context) override {
        tresult r = AudioEffect::initialize(context);
        if (r != kResultTrue) return r;
        addAudioOutput(STR16("Saida"), SpeakerArr::kStereo);
        for (int i = 0; i < kParamsCount; i++) {
            static const float def[kParamsCount] = { 0.0f, 0.2f, 0.5f, 0.5f, 0.75f, 0.5f, 0.35f, 0.5f, 0.5f, 0.35f, 1.0f, 0.0f };
            params[i] = def[i];
        }
        applyParams(-1);
        return kResultTrue;
    }

    tresult PLUGIN_API setBusArrangements(SpeakerArrangement* inputs, int32 numIns, SpeakerArrangement* outputs, int32 numOuts) override {
        if (numIns == 0 && numOuts == 1 && outputs[0] == SpeakerArr::kStereo)
            return AudioEffect::setBusArrangements(inputs, numIns, outputs, numOuts);
        // alguns hosts sempre oferecem 1 entrada: aceita e ignora
        if (numOuts == 1 && outputs[0] == SpeakerArr::kStereo)
            return AudioEffect::setBusArrangements(inputs, numIns, outputs, numOuts);
        return kResultFalse;
    }

    tresult PLUGIN_API canProcessSampleSize(int32 symbolicSampleSize) override {
        return symbolicSampleSize == kSample32 ? kResultOk : kResultFalse;
    }

    tresult PLUGIN_API setActive(TBool state) override {
        if (state) startBed();
        else stopBed();
        return AudioEffect::setActive(state);
    }

    tresult PLUGIN_API setProcessing(TBool state) override { return state ? kResultOk : kResultOk; }

    tresult PLUGIN_API process(ProcessData& data) override {
        // 1) parâmetros SEMPRE (mesmo em chamadas de flush com numSamples == 0)
        if (data.inputParameterChanges) {
            int32 n = data.inputParameterChanges->getParameterCount();
            for (int32 i = 0; i < n; i++) {
                if (auto* q = data.inputParameterChanges->getParameterData(i)) {
                    int32 off = 0; ParamValue v = 0; int32 np = q->getPointCount();
                    if (np > 0 && q->getPoint(np - 1, off, v) == kResultTrue) {
                        int id = q->getParameterId();
                        if (id >= 0 && id < kParamsCount) { params[id] = (float)v; applyParams(id); }
                    }
                }
            }
        }
        int32 ns = data.numSamples;
        if (ns <= 0) return kResultTrue;
        float* outL = nullptr, *outR = nullptr;
        if (data.numOutputs > 0 && data.outputs[0].channelBuffers32) {
            outL = data.outputs[0].channelBuffers32[0];
            outR = data.outputs[0].numChannels > 1 ? data.outputs[0].channelBuffers32[1] : outL;
        }
        if (!outL) return kResultTrue;
        std::memset(outL, 0, sizeof(float) * ns);
        if (outR != outL) std::memset(outR, 0, sizeof(float) * ns);

        pollPending();
        if (bypass || !active) return kResultTrue;

        const float xfLen = std::max(1.0f, crossfade * sr);
        for (int32 i = 0; i < ns; i++) {
            float al = active->L(posA), ar = active->R(posA);
            float bl = 0, br = 0; float g = 0;
            if (incoming) {
                bl = incoming->L(posB); br = incoming->R(posB);
                g = clampf(xf / xfLen, 0.0f, 1.0f);
            }
            float l = al * (1.0f - g) + bl * g;
            float r = ar * (1.0f - g) + br * g;
            // crossfade igual-potência
            if (incoming) { float cg = std::cos(g * 1.5707963f), sg = std::sin(g * 1.5707963f); l = al * cg + bl * sg; r = ar * cg + br * sg; }

            l *= gainLin; r *= gainLin;
            // filtros suaves de tom (1 polo)
            lpL0 += lowCoef * (l - lpL0); lpR0 += lowCoef * (r - lpR0);
            float lh = l - lpL1; lpL1 += hiCoef * lh;
            float rh = r - lpR1; lpR1 += hiCoef * rh;
            l = lpL0 + lh * brightAmt + (l - lpL0) * lowAmt * 0.0f;
            r = lpR0 + rh * brightAmt + (r - lpR0) * lowAmt * 0.0f;
            l *= mix; r *= mix;
            outL[i] = clampf(l, -1.0f, 1.0f);
            outR[i] = clampf(r, -1.0f, 1.0f);

            posA += 1.0; if (posA >= active->frames) posA -= active->frames;
            if (incoming) {
                posB += 1.0; if (posB >= incoming->frames) posB -= incoming->frames;
                xf += 1.0f;
                if (xf >= xfLen) {
                    active = incoming; incoming.reset(); posA = posB; posB = 0; xf = 0;
                }
            }
        }
        return kResultTrue;
    }

    tresult PLUGIN_API setState(IBStream* state) override {
        if (!state) return kResultFalse;
        IBStreamer s(state, kLittleEndian);
        int32 n = 0;
        if (!s.readInt32(n)) return kResultFalse;
        for (int32 i = 0; i < n && i < kParamsCount; i++) { float v = 0; if (!s.readFloat(v)) break; params[i] = v; }
        applyParams(-1);
        return kResultOk;
    }
    tresult PLUGIN_API getState(IBStream* state) override {
        if (!state) return kResultFalse;
        IBStreamer s(state, kLittleEndian);
        s.writeInt32(kParamsCount);
        for (int32 i = 0; i < kParamsCount; i++) s.writeFloat(params[i]);
        return kResultOk;
    }

private:
    float params[kParamsCount] = {};
    float sr = 48000.0f;
    float gainLin = 0.75f, brightAmt = 1.0f, lowAmt = 0.0f, mix = 1.0f, crossfade = 1.4f;
    bool bypass = false;
    float lpL0 = 0, lpR0 = 0, lpL1 = 0, lpR1 = 0, lowCoef = 0.03f, hiCoef = 0.2f;

    std::shared_ptr<Lev> active, incoming, queued;
    std::shared_ptr<Lev> pending;         // escrito pela thread de render
    std::mutex mtx;
    std::thread worker;
    std::atomic<bool> busy{false};
    bool dirty = false;
    bool started = false;
    double posA = 0, posB = 0;
    float xf = 0;
    int builtSound = -1;

    void applyParams(int changed) {
        sr = (float)(processSetup.sampleRate > 0 ? processSetup.sampleRate : 48000.0);
        gainLin = params[kGain] * 0.85f;
        brightAmt = ((params[kBright] - 0.5f) * 2.0f) + 1.0f; // 0..2 (1 = neutro)
        lowAmt = (params[kLow] - 0.5f) * 2.0f;
        mix = params[kMix];
        crossfade = 0.15f + params[kCrossfade] * 4.0f;
        bypass = params[kBypass] > 0.5f;
        lowCoef = 1.0f - std::exp(-2.0f * 3.14159f * 260.0f / sr);
        hiCoef = 1.0f - std::exp(-2.0f * 3.14159f * 2600.0f / sr);
        if (changed == kSound || changed == kSeed || changed == kPitch || changed == kReverb || changed == kDuration || changed == -1) {
            requestRebuild();
        }
    }

    void startBed() {
        started = true;
        requestRebuild();
    }
    void stopBed() {
        active.reset(); incoming.reset(); queued.reset();
    }

    void requestRebuild() {
        if (!started) return;
        if (busy.load()) { dirty = true; return; }
        int sound = sndIndex(params[kSound]);
        int seed = 1 + (int)std::lround(params[kSeed] * 999);
        float pitch = 0.5f + params[kPitch] * 1.5f;
        float rev = params[kReverb];
        float dur = 6.0f + params[kDuration] * 54.0f;
        float srr = sr > 0 ? sr : 48000.0f;
        busy = true;
        dirty = false;
        if (worker.joinable()) worker.join();
        started = true;
        worker = std::thread([this, sound, seed, pitch, rev, dur, srr]() {
            OndaOpts o;
            std::memset(&o, 0, sizeof(o));
            o.sr = srr; o.duration = dur; o.seed = (unsigned int)seed;
            o.pitch = pitch; o.gain = 1.0f; o.pan = 0.0f;
            o.reverb = rev; o.reverb_seconds = 3.0f; o.normalize = 1; o.fast = 0;
            auto lev = std::make_shared<Lev>();
            lev->a = onda_render(kPresetIds[sound], &o);
            lev->frames = lev->a ? lev->a->frames : 0;
            {
                std::lock_guard<std::mutex> lk(mtx);
                pending = lev;
            }
            busy.store(false);
        });
    }

    void pollPending() {
        if (!busy.load() && dirty) { dirty = false; requestRebuild(); }
        std::shared_ptr<Lev> p;
        { std::lock_guard<std::mutex> lk(mtx); if (pending) { p = pending; pending.reset(); } }
        if (!p || p->frames <= 0) return;
        if (!active) { active = p; posA = 0; return; }
        if (!incoming) { incoming = p; posB = 0; xf = 0; return; }
        queued = p; // entra depois do crossfade atual
        // se o crossfade atual terminou, promove
    }

public:
    // promove fila quando o crossfade acaba (chamado no fim de process)
    void tickQueue() {
        if (!incoming && queued) { incoming = queued; queued.reset(); posB = 0; xf = 0; }
    }

    OBJ_METHODS(OndaProcessor, AudioEffect)
};

} // namespace Onda

#define stringPluginName "ONDA Ambient"
BEGIN_FACTORY_DEF("ONDA", "https://onda.local", "onda@local", 2)
DEF_CLASS(Onda::OndaProcessorUID_tuid, Steinberg::PClassInfo::kManyInstances, kVstAudioEffectClass,
          stringPluginName, Steinberg::Vst::kDistributable, "Instrument|Synth", "2.0.0",
          kVstVersionString, Onda::OndaProcessor::createInstance, nullptr)
DEF_CLASS(Onda::OndaControllerUID_tuid, Steinberg::PClassInfo::kManyInstances, kVstComponentControllerClass,
          stringPluginName " Controller", 0, "", "2.0.0", kVstVersionString,
          Onda::OndaController::createInstance, nullptr)
END_FACTORY
