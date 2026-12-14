# L2 — Boundary Layers, Wakes & Vortex Shedding

**Module:** Lecture 2 · Viscous Flows & Spectral Analysis  
**Topics:** Laminar–Turbulent Transition, Separation, Bluff vs. Streamlined Wakes, Strouhal Number, Nyquist & Welch PSD  
**Core Formula:** $\mathrm{St} = f D / U$

---

## 1. Boundary Layers and Laminar–Turbulent Transition

:::source missing | Flat-plate $\mathrm{Re}_x$ transition table source slide or PDF page not supplied

Whenever a real viscous fluid flows past a solid wall, the **no-slip condition** forces the fluid velocity right at the surface to zero ($u(y=0) = 0$). Velocity recovers to $99\%$ of the freestream value $U$ across a thin **boundary layer** of thickness $\delta(x)$.

The local Reynolds number governs whether the boundary layer is laminar or turbulent:

$$\mathrm{Re}_x = \frac{\rho U x}{\mu} = \frac{U x}{\nu}$$

| Regime | Typical $\mathrm{Re}_x$ (Flat Plate) | Near-Wall Velocity Profile | Resistance to Separation |
| --- | --- | --- | --- |
| **Laminar** | $< 5 \times 10^5$ | Smooth, parabolic, low near-wall momentum | Weak — separates easily |
| **Turbulent** | $> 5 \times 10^5$ | Fuller profile due to eddy mixing | Strong — delays separation |

## 2. Adverse Pressure Gradient & Flow Separation

:::source L2 Slides · Slide 2 | L2_Slides.html#slide-2 | Separation criterion & drag crisis

When flow moves into a region where static pressure increases in the downstream direction ($\mathrm{d}p/\mathrm{d}x > 0$, an **adverse pressure gradient**), slow fluid near the wall loses momentum until the wall shear stress vanishes:

$$\left.\frac{\partial u}{\partial y}\right|_{y=0} = 0$$

Downstream of this separation point, near-wall flow reverses direction and the boundary layer detaches from the surface into a wide, recirculating wake. Because turbulent boundary layers continuously transport high-momentum fluid from the outer flow toward the wall, they withstand stronger adverse pressure gradients before separating — explaining the classic **drag crisis** of a circular cylinder or dimpled golf ball.

## 3. Cylinder vs. Airfoil Wakes

:::source L2 Slides · Slide 3 | L2_Slides.html#slide-3 | Bluff vs. streamlined wake topology

A bluff body (such as a circular cylinder) and a streamlined airfoil of equal frontal thickness produce drastically different wakes:

:::figure figures/diag_wake_flow.svg | Bluff circular cylinder producing early separation and an alternating von Karman vortex street vs. streamlined airfoil maintaining an attached boundary layer and narrow momentum deficit.

- **Circular cylinder:** Flow separates early ($\theta \approx 82^\circ$ laminar), creating a low-pressure base region behind the cylinder. **Pressure (form) drag** dominates total drag, and the two unstable shear layers roll up into an alternating **von Kármán vortex street**.
- **Streamlined airfoil (low $\alpha$):** Gentle aft tapering keeps the adverse pressure gradient mild so the boundary layer stays attached to the trailing edge. Total drag is roughly an order of magnitude smaller and is dominated by **skin friction**.

## 4. Strouhal Number & Vortex Shedding

:::source L2 Slides · Slide 4 | L2_Slides.html#slide-4 | Strouhal scaling & wake probe placement

The alternating shedding frequency $f$ of a von Kármán vortex street collapses onto a dimensionless constant — the **Strouhal number**:

$$\mathrm{St} = \frac{f D}{U}$$

For a smooth circular cylinder across the broad subcritical range ($300 \lesssim \mathrm{Re}_D \lesssim 2 \times 10^5$), $\mathrm{St} \approx 0.20$. Knowing $D$ and measuring the dominant spectral peak $f$ in the wake therefore provides a non-intrusive check on flow speed — or lets structural engineers predict resonance hazards on bridges, chimneys, and probe stems.

:::widget karman-shedding

## 5. Spectral Measurement: Nyquist Criterion & Welch PSD

:::source L2 Slides · Slide 5 | L2_Slides.html#slide-5 | Nyquist sampling & Welch PSD averaging

To measure the shedding frequency $f$ cleanly with a hot-wire or unsteady pressure sensor, two signal-processing rules are essential:

1. **Nyquist–Shannon Sampling Theorem:** The sampling rate $f_s$ must exceed twice the highest frequency component present in the signal ($f_s > 2 f_{\max}$), and an analog **anti-aliasing low-pass filter** must attenuate energy above $f_s/2$ before digitization.
2. **Welch's Power Spectral Density (PSD):** A single raw FFT of a noisy turbulent wake has $100\%$ relative variance at every frequency bin! Welch's method divides the time series into $K$ overlapping, windowed segments (e.g., Hann window, $50\%$ overlap), computes each segment's periodogram, and averages them to reduce variance by roughly a factor of $K$ at the cost of coarser frequency resolution $\Delta f = f_s / N_{\text{seg}}$.

:::explain Trade-off between frequency resolution and spectral variance
With total record duration $T = 10\,\text{s}$:
- Using $1$ block ($T_{\text{seg}} = 10\,\text{s}$) gives fine resolution $\Delta f = 0.1\,\text{Hz}$ but a very noisy spectrum.
- Splitting into $10$ non-overlapping blocks ($T_{\text{seg}} = 1\,\text{s}$) coarsens resolution to $\Delta f = 1.0\,\text{Hz}$ while cutting spectral standard deviation by $\sqrt{10} \approx 3.2\times$.
:::

## 6. Oral Defense Prep (What / How / Why)

- **What physically causes boundary-layer separation?** An adverse pressure gradient ($\mathrm{d}p/\mathrm{d}x > 0$) decelerates low-momentum near-wall fluid until $(\partial u/\partial y)_{y=0} = 0$, detaching the shear layer.
- **How did we extract a clean shedding frequency peak from noisy wake data?** By sampling well above the Nyquist limit ($f_s > 2 f_{\max}$) with anti-aliasing filtering and computing a Hann-windowed Welch PSD across overlapping segments.
- **Why does a turbulent boundary layer often reduce the total drag of a bluff cylinder?** Because turbulent eddy mixing energizes near-wall fluid, delaying separation toward the rear of the cylinder and shrinking the low-pressure wake far more than skin friction increases.
