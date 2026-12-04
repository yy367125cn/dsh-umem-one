# 质量分类器自学习：从现有 v3 权重出发，用真实记忆库数据微调
# 用法：python train_quality_local.py <data.jsonl> <src_model_dir> <out_dir>
import json, sys, random, time
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

random.seed(0); np.random.seed(0); torch.manual_seed(0); torch.set_num_threads(2)
DATA = sys.argv[1] if len(sys.argv) > 1 else 'quality_data.jsonl'
SRC = sys.argv[2] if len(sys.argv) > 2 else 'model-quality'
OUT = sys.argv[3] if len(sys.argv) > 3 else 'quality-finetuned'
L, D = 48, 64
EPOCHS, BATCH, LR = 20, 32, 1e-3

meta = json.load(open(f'{SRC}/model.json', encoding='utf-8'))
chars = json.load(open(f'{SRC}/chars.json', encoding='utf-8'))
char2id = {c: i + 2 for i, c in enumerate(chars)}
char2id['<pad>'] = 0; char2id['<unk>'] = 1
V = len(chars) + 2

def enc(s):
    ids = [char2id.get(c, 1) for c in str(s)][:L]
    return ids + [0] * (L - len(ids))

class Cls(nn.Module):
    def __init__(self, V, D=64):
        super().__init__()
        self.emb = nn.Embedding(V, D, padding_idx=0)
        self.c3 = nn.Conv1d(D, D, 3, padding=1)
        self.c5 = nn.Conv1d(D, D, 5, padding=2)
        self.fc1 = nn.Linear(2 * D, 2 * D)
        self.fc2 = nn.Linear(2 * D, 1)
    def forward(self, ids):
        m = (ids != 0).float().unsqueeze(-1)
        x = self.emb(ids).transpose(1, 2)
        x = F.relu(self.c3(x)); x = F.relu(self.c5(x))
        x = x.transpose(1, 2)
        s = m.sum(1).clamp(min=1)
        mean = (x * m).sum(1) / s
        mx = x.masked_fill(m == 0, -1e9).max(1).values
        z = torch.cat([mean, mx], -1)
        h = F.relu(self.fc1(z))
        return torch.sigmoid(self.fc2(h)).squeeze(-1)

model = Cls(V)
raw = open(f'{SRC}/model.bin', 'rb').read()
def get(n):
    mm = meta[n]
    arr = np.frombuffer(raw[mm['offset']:mm['offset'] + mm['n'] * 4], dtype=np.float32)
    return torch.from_numpy(arr.reshape(mm['shape']).copy())
model.load_state_dict({
  'emb.weight': get('emb.weight'), 'c3.weight': get('c3.weight'), 'c3.bias': get('c3.bias'),
  'c5.weight': get('c5.weight'), 'c5.bias': get('c5.bias'),
  'fc1.weight': get('fc1.weight'), 'fc1.bias': get('fc1.bias'),
  'fc2.weight': get('fc2.weight'), 'fc2.bias': get('fc2.bias'),
})
print('loaded v3 base:', sum(p.numel() for p in model.parameters()), 'params')

rows = [json.loads(l) for l in open(DATA, encoding='utf-8') if l.strip()]
rows = [(r['text'], int(r['label'])) for r in rows if len(str(r.get('text', ''))) >= 2]
pos = sum(1 for _, y in rows if y == 1)
print('samples:', len(rows), '| pos:', pos, '| neg:', len(rows) - pos)
if len(rows) < 20:
    print('too few, abort'); sys.exit(0)

opt = torch.optim.AdamW(model.parameters(), lr=LR)
t0 = time.time()
for ep in range(EPOCHS):
    random.shuffle(rows); tot = 0.0; nb = 0
    for i in range(0, len(rows), BATCH):
        b = rows[i:i+BATCH]
        x = torch.tensor([enc(t) for t, _ in b])
        y = torch.tensor([float(v) for _, v in b])
        p = model(x)
        loss = F.binary_cross_entropy(p, y)
        opt.zero_grad(); loss.backward(); opt.step()
        tot += loss.item(); nb += 1
    if ep % 5 == 0 or ep == EPOCHS - 1:
        print(f'epoch {ep} loss {tot/max(1,nb):.3f} {time.time()-t0:.1f}s', flush=True)
model.eval()

import os
os.makedirs(OUT, exist_ok=True)
sd = model.state_dict()
order = ['emb.weight','c3.weight','c3.bias','c5.weight','c5.bias','fc1.weight','fc1.bias','fc2.weight','fc2.bias']
buf = []; meta2 = {}; off = 0
for name in order:
    w = sd[name].detach().cpu().numpy().astype(np.float32)
    meta2[name] = {'shape': list(w.shape), 'offset': off, 'n': int(w.size)}
    b = w.tobytes(); buf.append(b); off += len(b)
open(f'{OUT}/model.bin','wb').write(b''.join(buf))
json.dump(meta2, open(f'{OUT}/model.json','w', encoding='utf-8'), ensure_ascii=False)
json.dump(chars, open(f'{OUT}/chars.json','w', encoding='utf-8'), ensure_ascii=False)
print('exported:', OUT, round(off/1e6, 2), 'MB')
