"""Translate one small batch on the phone, then release the model memory."""

import json
import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parent / '.translation'
sys.path.insert(0, str(root / 'lib'))
import ctranslate2
import sentencepiece

model = root / 'translate-en_zh-1_9'
tokenizer = sentencepiece.SentencePieceProcessor(model_file=str(model / 'sentencepiece.model'))
translator = ctranslate2.Translator(str(model / 'model'), device='cpu',
                                   compute_type='int8', intra_threads=2)
texts = json.load(sys.stdin)
results = translator.translate_batch(tokenizer.encode(texts, out_type=str),
                                     beam_size=3, max_input_length=512,
                                     max_decoding_length=384, no_repeat_ngram_size=4)


def clean(result):
    text = tokenizer.decode(result.hypotheses[0]).replace('▁', ' ').strip()
    text = re.sub(r'\s+([。，！？；：])', r'\1', text)
    text = re.sub(r'(?<=[\u4e00-\u9fff]),\s*', '，', text)
    return re.sub(r'\s*\.$', '。', text)


print(json.dumps([clean(result) for result in results]))
