from pathlib import Path
from collections import deque
import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets" / "products"
OUT.mkdir(parents=True, exist_ok=True)

FILES = {  # Original package artwork is preserved; only connected background pixels are removed.
    "creatina.png": "creatina.png",
    "comdor.webp": "comdor.png",
    "magnesio.jpg": "magnesio.png",
    "omega.webp": "omega.png",
    "cogumelodosol.webp": "cogumelo.png",
}

def remove_edge_background(rgb, tolerance=34):
    h, w = rgb.shape[:2]
    # Estimate the studio background from the four corners.
    corners = np.array([rgb[0,0], rgb[0,w-1], rgb[h-1,0], rgb[h-1,w-1]], dtype=np.float32)
    bg = np.median(corners, axis=0)
    delta = np.max(np.abs(rgb.astype(np.float32) - bg), axis=2)
    candidate = (delta < tolerance).astype(np.uint8)
    count, labels = cv2.connectedComponents(candidate, connectivity=8)
    edge_labels = set(np.unique(np.concatenate([labels[0], labels[-1], labels[:,0], labels[:,-1]])).tolist())
    background = np.isin(labels, list(edge_labels)) & (labels != 0)
    # Expand a little into antialiased edge pixels and soften the cutout.
    dist = cv2.distanceTransform((~background).astype(np.uint8), cv2.DIST_L2, 3)
    alpha = np.where(background, 0, 255).astype(np.uint8)
    edge = cv2.GaussianBlur(alpha, (0,0), 0.8)
    alpha = np.where(background, 0, edge).astype(np.uint8)
    # Preserve a narrow soft transition rather than a white halo.
    alpha[dist < 1.2] = np.minimum(alpha[dist < 1.2], 190)
    return alpha

def cutout_cogumelo(rgb):
    h, w = rgb.shape[:2]
    mask = np.zeros((h,w), np.uint8)
    rect = (int(w*.34), int(h*.30), int(w*.36), int(h*.66))
    bgd = np.zeros((1,65), np.float64)
    fgd = np.zeros((1,65), np.float64)
    cv2.grabCut(cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR), mask, rect, bgd, fgd, 9, cv2.GC_INIT_WITH_RECT)
    alpha = np.where((mask==cv2.GC_FGD)|(mask==cv2.GC_PR_FGD),255,0).astype(np.uint8)
    # Keep the bottle-shaped central component only.
    n, labels, stats, centroids = cv2.connectedComponentsWithStats((alpha>0).astype(np.uint8),8)
    if n > 1:
        candidates = []
        for i in range(1,n):
            x,y,ww,hh,area = stats[i]
            if x < w*.2 or x+ww > w*.82: continue
            candidates.append((area,i))
        if candidates:
            chosen=max(candidates)[1]
            alpha=np.where(labels==chosen,255,0).astype(np.uint8)
    alpha=cv2.medianBlur(alpha,5)
    return cv2.GaussianBlur(alpha,(0,0),0.7)

for source, destination in FILES.items():
    src = ROOT / source
    if not src.exists():
        raise FileNotFoundError(src)
    image = Image.open(src).convert("RGB")
    rgb = np.array(image)
    if source == "cogumelodosol.webp":
        alpha = cutout_cogumelo(rgb)
    else:
        alpha = remove_edge_background(rgb)
    rgba = np.dstack([rgb, alpha])
    ys, xs = np.where(alpha > 8)
    if len(xs):
        pad = max(12, int(max(xs.max()-xs.min(), ys.max()-ys.min())*.035))
        x0=max(0,xs.min()-pad); x1=min(rgba.shape[1],xs.max()+pad+1)
        y0=max(0,ys.min()-pad); y1=min(rgba.shape[0],ys.max()+pad+1)
        rgba=rgba[y0:y1,x0:x1]
    Image.fromarray(rgba, "RGBA").save(OUT / destination, optimize=True)
    print(f"Generated {OUT / destination}: {rgba.shape[1]}x{rgba.shape[0]}, transparent pixels={(alpha==0).sum()}")
