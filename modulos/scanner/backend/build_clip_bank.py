"""Build precomputed L2-normalized MobileCLIP-S0 text embeddings into `backend/data/mobileclip_prompts.npz`.

Uses the exact BPE vocab + merges from `Xenova/mobileclip_s0/tokenizer.json` and
`text_model_int8.onnx` with zero external tokenizer dependencies beyond `regex`.
"""
from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path
from typing import Dict, List

import numpy as np
import onnxruntime as ort
import regex as re

from .clip_vocab import MATERIAL_SPECS, OBJECT_CLIP_PROMPTS, ROOM_STYLES, ROOM_TYPES


@lru_cache()
def _bytes_to_unicode() -> Dict[int, str]:
    bs = (
        list(range(ord("!"), ord("~") + 1))
        + list(range(ord("¡"), ord("¬") + 1))
        + list(range(ord("®"), ord("ÿ") + 1))
    )
    cs = bs[:]
    n = 0
    for b in range(2**8):
        if b not in bs:
            bs.append(b)
            cs.append(2**8 + n)
            n += 1
    return dict(zip(bs, [chr(c) for c in cs]))


def _get_pairs(word):
    pairs = set()
    prev = word[0]
    for ch in word[1:]:
        pairs.add((prev, ch))
        prev = ch
    return pairs


class ClipBPETokenizer:
    def __init__(self, tokenizer_json_path: str | Path):
        data = json.load(open(tokenizer_json_path, "r", encoding="utf-8"))
        self.vocab: Dict[str, int] = data["model"]["vocab"]
        merges_raw = data["model"]["merges"]
        merges = [tuple(m.split(" ")) if isinstance(m, str) else tuple(m) for m in merges_raw]
        self.bpe_ranks = dict(zip(merges, range(len(merges))))
        self.byte_encoder = _bytes_to_unicode()
        self.sot = self.vocab.get("<|startoftext|>", 49406)
        self.eot = self.vocab.get("<|endoftext|>", 49407)
        self.pad = 0
        self.cache: Dict[str, str] = {"<|startoftext|>": "<|startoftext|>", "<|endoftext|>": "<|endoftext|>"}
        self.pat = re.compile(
            r"""<\|startoftext\|>|<\|endoftext\|>|'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]|[^\s\p{L}\p{N}]+""",
            re.IGNORECASE,
        )

    def bpe(self, token: str) -> str:
        if token in self.cache:
            return self.cache[token]
        word = tuple(token[:-1]) + (token[-1] + "</w>",)
        pairs = _get_pairs(word)
        if not pairs:
            return token + "</w>"
        while True:
            bigram = min(pairs, key=lambda p: self.bpe_ranks.get(p, float("inf")))
            if bigram not in self.bpe_ranks:
                break
            first, second = bigram
            new_word = []
            i = 0
            while i < len(word):
                try:
                    j = word.index(first, i)
                    new_word.extend(word[i:j])
                    i = j
                except ValueError:
                    new_word.extend(word[i:])
                    break
                if word[i] == first and i < len(word) - 1 and word[i + 1] == second:
                    new_word.append(first + second)
                    i += 2
                else:
                    new_word.append(word[i])
                    i += 1
            word = tuple(new_word)
            if len(word) == 1:
                break
            pairs = _get_pairs(word)
        out = " ".join(word)
        self.cache[token] = out
        return out

    def encode_batch(self, texts: List[str], context_len: int = 77) -> np.ndarray:
        arr = np.full((len(texts), context_len), self.pad, dtype=np.int64)
        for i, text in enumerate(texts):
            clean = re.sub(r"\s+", " ", text.strip().lower())
            ids = [self.sot]
            for tok in re.findall(self.pat, clean):
                enc = "".join(self.byte_encoder[b] for b in tok.encode("utf-8"))
                for btok in self.bpe(enc).split(" "):
                    if btok in self.vocab:
                        ids.append(self.vocab[btok])
            ids = ids[: context_len - 1] + [self.eot]
            arr[i, : len(ids)] = ids
        return arr


def _l2(x: np.ndarray) -> np.ndarray:
    n = np.linalg.norm(x, axis=-1, keepdims=True)
    return x / np.maximum(n, 1e-8)


def build_bank(model_dir: str | Path | None = None, out_path: str | Path | None = None) -> Path:
    mdir = Path(model_dir or os.environ.get("PRISMA3D_MODEL_DIR") or (Path.home() / ".cache" / "prisma3d-models"))
    out = Path(out_path or (Path(__file__).resolve().parent / "data" / "mobileclip_prompts.npz"))
    out.parent.mkdir(parents=True, exist_ok=True)

    tok = ClipBPETokenizer(mdir / "mobileclip_s0_tokenizer.json")
    ort.set_default_logger_severity(3)
    sess = ort.InferenceSession(str(mdir / "mobileclip_s0_text_q8.onnx"), providers=["CPUExecutionProvider"])

    def encode_texts(texts: List[str]) -> np.ndarray:
        ids = tok.encode_batch(texts)
        chunks = []
        for s in range(0, len(ids), 24):
            e = sess.run(None, {"input_ids": ids[s : s + 24]})[0].astype(np.float32)
            chunks.append(e)
        return _l2(np.concatenate(chunks, axis=0))

    def encode_grouped(spec_map: Dict[str, dict]) -> tuple[np.ndarray, np.ndarray]:
        keys = list(spec_map.keys())
        vecs = []
        for k in keys:
            prompts = spec_map[k]["prompts"]
            embs = encode_texts(prompts)
            vecs.append(_l2(embs.mean(axis=0, keepdims=True))[0])
        return np.array(keys, dtype=object), np.stack(vecs, axis=0).astype(np.float16)

    mat_keys, mat_vecs = encode_grouped(MATERIAL_SPECS)
    room_keys, room_vecs = encode_grouped(ROOM_TYPES)
    style_keys, style_vecs = encode_grouped(ROOM_STYLES)

    obj_keys = np.array(list(OBJECT_CLIP_PROMPTS.keys()), dtype=object)
    obj_vecs = encode_texts([OBJECT_CLIP_PROMPTS[k] for k in obj_keys]).astype(np.float16)

    np.savez_compressed(
        out,
        mat_keys=mat_keys.astype(str),
        mat_vecs=mat_vecs,
        room_keys=room_keys.astype(str),
        room_vecs=room_vecs,
        style_keys=style_keys.astype(str),
        style_vecs=style_vecs,
        obj_keys=obj_keys.astype(str),
        obj_vecs=obj_vecs,
    )
    print(f"Saved {out} ({out.stat().st_size/1024:.1f} KB): {len(mat_keys)} materials, {len(room_keys)} rooms, {len(style_keys)} styles, {len(obj_keys)} objects")
    return out


if __name__ == "__main__":
    build_bank()
