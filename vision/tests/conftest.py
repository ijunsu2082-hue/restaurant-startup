import sys
from pathlib import Path

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
cv2.setNumThreads(1)  # tests run side by side
