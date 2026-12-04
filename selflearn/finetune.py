# 自学习微调：从 v2 底座权重出发，用本地记忆库训练对继续训练
# 用法：python finetune.py <pairs.jsonl> <模型目录> <输出目录>
import json, sys, random, time
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

random.seed(0); np.random.seed(0); torch.manual_seed(0); torch.set_num_threads(2)
PAIRS = sys.argv[1] if len(sys.argv) > 1 else 'pairs.jsonl'
SRC = sys.argv[2] if len(sys.argv) > 2 else 'model'
OUT = sys.argv[3] if len(sys.argv) > 3 else 'model-finetuned'
QL, DL, D = 64, 160, 128
EPOCHS = 8; BATCH = 16; TEMP = 0.07; LR = 2e-4

meta = json.load(open(f'{SRC}/model.json', encoding='utf-8'))
chars = json.load(open(f'{SRC}/chars_real.json', encoding='utf-8'))
char2id = {c: i + 2 for i, c in enumerate(chars)}
char2id['<pad>'] = 0; char2id['<unk>'] = 1
V = len(chars) + 2

def enc(s, L):
    ids = [char2id.get(c, 1) for c in str(s)][:L]
    return ids + [0] * (L - len(ids))

class Enc(nn.Module):
    def __init__(self, V, D=128):
        super().__init__()
        self.emb = nn.Embedding(V, D, padding_idx=0)
        self.c3 = nn.Conv1d(D, D, 3, padding=1)
        self.c5 = nn.Conv1d(D, D, 5, padding=2)
        self.fc = nn.Linear(2 * D, 128)
    def forward(self, ids):
        m = (ids != 0).float().unsqueeze(-1)
        x = self.emb(ids).transpose(1, 2)
        x = F.relu(self.c3(x)); x = F.relu(self.c5(x))
        x = x.transpose(1, 2)
        s = m.sum(1).clamp(min=1)
        mean = (x * m).sum(1) / s
        mx = x.masked_fill(m == 0, -1e9).max(1).values
        z = self.fc(torch.cat([mean, mx], -1))
        return F.normalize(z, dim=-1)

model = Enc(V)
raw = open(f'{SRC}/model.bin', 'rb').read()
def get(n):
    m = meta[n]
    arr = np.frombuffer(raw[m['offset']:m['offset'] + m['n'] * 4], dtype=np.float32)
    return torch.from_numpy(arr.reshape(m['shape']).copy())
state = {
  'emb.weight': get('emb.weight'), 'c3.weight': get('c3.weight'), 'c3.bias': get('c3.bias'),
  'c5.weight': get('c5.weight'), 'c5.bias': get('c5.bias'),
  'fc.weight': get('fc.weight'), 'fc.bias': get('fc.bias'),
}
model.load_state_dict(state)
print('loaded v2 base:', sum(p.numel() for p in model.parameters()), 'params')

pairs = [json.loads(l) for l in open(PAIRS, encoding='utf-8') if l.strip()]
pairs = [(p['query'], p['positive']) for p in pairs if len(p.get('query','')) >= 4 and len(p.get('positive','')) >= 10]
print('pairs:', len(pairs))
if len(pairs) < 8:
    print('too few pairs, abort'); sys.exit(0)

opt = torch.optim.AdamW(model.parameters(), lr=LR)
t0 = time.time()
for ep in range(EPOCHS):
    random.shuffle(pairs); tot = 0.0; nb = 0
    for i in range(0, len(pairs), BATCH):
        b = pairs[i:i+BATCH]
        qid = torch.tensor([enc(q, QL) for q, _ in b])
        did = torch.tensor([enc(c, DL) for _, c in b])
        qv = model(qid); dv = model(did)
        sim = qv @ dv.t() / TEMP
        labels = torch.arange(len(b))
        loss = (F.cross_entropy(sim, labels) + F.cross_entropy(sim.t(), labels)) / 2
        opt.zero_grad(); loss.backward(); opt.step()
        tot += loss.item(); nb += 1
    print(f'epoch {ep} loss {tot/max(1,nb):.3f} {time.time()-t0:.1f}s', flush=True)
model.eval()

import os
os.makedirs(OUT, exist_ok=True)
sd = model.state_dict()
order = ['emb.weight','c3.weight','c3.bias','c5.weight','c5.bias','fc.weight','fc.bias']
buf = []; meta2 = {}; off = 0
for name in order:
    w = sd[name].detach().cpu().numpy().astype(np.float32)
    meta2[name] = {'shape': list(w.shape), 'offset': off, 'n': int(w.size)}
    b = w.tobytes(); buf.append(b); off += len(b)
open(f'{OUT}/model.bin','wb').write(b''.join(buf))
json.dump(meta2, open(f'{OUT}/model.json','w', encoding='utf-8'), ensure_ascii=False)
json.dump(chars, open(f'{OUT}/chars.json','w', encoding='utf-8'), ensure_ascii=False)
print('exported:', OUT, off/1e6, 'MB')
