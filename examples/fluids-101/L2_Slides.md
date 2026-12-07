:::kicker Lecture 2 · Viscous Flows & Spectral Analysis
# Boundary Layers, Wakes & Vortex Shedding

:::fund Core Takeaway
Boundary-layer separation transforms a smooth, attached flow into a wide low-pressure wake — turning skin-friction drag into massive **pressure drag** and periodic **von Kármán vortex shedding**.
:::

:::math
\mathrm{St} = \frac{f D}{U} \approx 0.20 \qquad (300 \lesssim \mathrm{Re}_D \lesssim 2\times 10^5)
:::

- **Key skills:** Predict separation, compare bluff vs. streamlined wakes, and extract clean shedding peaks via Welch PSD.

---

:::kicker Slide 2 · Boundary-Layer Physics
# Laminar vs. Turbulent & Adverse Pressure Gradient

:::grid-2
**Separation Condition**
- Requires an **adverse pressure gradient** ($\mathrm{d}p/\mathrm{d}x > 0$).
- Occurs exactly when wall shear hits zero:
  $$\left.\frac{\partial u}{\partial y}\right|_{y=0} = 0$$
::col::
:::fund Why Turbulence Delays Separation
Turbulent eddies mix high-momentum outer fluid down toward the wall, giving a fuller profile that resists flow reversal longer than a laminar boundary layer.
:::
:::

:::explain Why does a dimpled golf ball fly farther than a smooth sphere?
Dimples trip the boundary layer to turbulence at lower $\mathrm{Re}_D$, delaying separation toward the rear of the ball and shrinking the low-pressure wake (the **drag crisis**).
:::

---

:::kicker Slide 3 · Wake Topology
# Circular Cylinder vs. Streamlined Airfoil

:::figure figures/diag_wake_flow.svg | Early separation and alternating von Karman vortex street behind a circular cylinder vs. attached flow and narrow wake behind a streamlined airfoil.

:::trap Exam Trap: Wetted Area vs. Total Drag
An airfoil has far *more* wetted surface area than a cylinder of equal thickness — yet roughly **$10\times$ lower total drag** because avoiding separation eliminates huge pressure drag.
:::

---

:::kicker Slide 4 · Shedding Frequency
# Strouhal Scaling in Bluff-Body Wakes

:::math
f = \mathrm{St}\,\frac{U}{D}
:::

- Doubling freestream speed $U$ **doubles** shedding frequency $f$.
- Doubling cylinder diameter $D$ **halves** shedding frequency $f$.
- Place the hot-wire slightly off-center ($y \approx 0.5\text{–}1.0\,D$) to capture the fundamental $f$ rather than the centerline $2f$ harmonic.

:::quiz Quick Check: A $D = 20\,\text{mm}$ cylinder sits in a $U = 10\,\text{m/s}$ wind tunnel ($\mathrm{St} = 0.20$). What is the shedding frequency $f$? | $f = \mathrm{St}\cdot U / D = 0.20 \times 10 / 0.020 = 100\,\text{Hz}$.

---

:::kicker Slide 5 · Spectral Estimation
# Nyquist Sampling & Welch's PSD Method

:::grid-2
**Nyquist–Shannon Rule**
- Sample at $f_s > 2 f_{\max}$ (typically $5\text{–}10\times f_{\max}$ in labs).
- Always use a **hardware anti-aliasing filter** before the ADC.
::col::
**Welch PSD Averaging**
- Split record into $K$ overlapping Hann-windowed blocks.
- Cuts spectral variance by $\sim K$ while trading off bin width $\Delta f = f_s/N_{\text{seg}}$.
:::

:::trap Exam Trap: Digital Anti-Aliasing?
You **cannot** remove aliasing after sampling! Once high-frequency energy folds below $f_s/2$, it is indistinguishable from real low-frequency flow oscillations.
:::

---

:::kicker Slide 6 · Oral Defense Drill
# 30-Second Exam Checkpoints

:::quiz Why does a single raw FFT of a turbulent wake look so jagged even if you sample for 60 seconds? | A raw periodogram's variance does not shrink with record length — only averaging multiple segments (Welch's method) reduces spectral variance.

:::quiz Why does a Hann window reduce spectral leakage compared to a rectangular cut? | Tapering each segment smoothly to zero at both ends removes artificial step discontinuities that otherwise smear peak energy into neighboring frequency bins.

:::fund Next Step
Open **L2 Exam Q&A** to drill all 9 What / How / Why questions and track mastery!
:::
