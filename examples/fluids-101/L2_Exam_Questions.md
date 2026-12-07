# L2 — Oral Exam Questions: Boundary Layers & Vortex Shedding

**Module:** Lecture 2 · Viscous Flows & Spectral Analysis  
**Format:** 3-Tier Oral Defense Drill (What / How / Why)

---

## Tier 1 — What Is This?

### Q1. Boundary-Layer Separation Criterion
- **Question:** What is the exact kinematic condition at the wall that defines boundary-layer separation?
- **30-Second Spoken Answer:**
  > Separation occurs when an adverse pressure gradient ($\mathrm{d}p/\mathrm{d}x > 0$) decelerates near-wall fluid until the velocity gradient at the wall — and therefore the wall shear stress $\tau_w$ — drops to zero. Immediately downstream, $(\partial u/\partial y)_{y=0}$ becomes negative, indicating reversed flow and detachment of the boundary layer from the surface.
- **Core Principle & Formula:**
  $$\tau_w = \mu \left.\frac{\partial u}{\partial y}\right|_{y=0} = 0, \qquad \frac{\mathrm{d}p}{\mathrm{d}x} > 0$$
- **Trap to Avoid:** Saying separation happens wherever velocity decreases — flow can decelerate without separating as long as $(\partial u/\partial y)_{y=0}$ stays positive.

### Q2. Strouhal Number Definition
- **Question:** What is the Strouhal number $\mathrm{St}$, and what value does a circular cylinder exhibit in subcritical flow?
- **30-Second Spoken Answer:**
  > The Strouhal number $\mathrm{St} = fD/U$ is the dimensionless vortex-shedding frequency, normalizing the shedding frequency $f$ by the convective timescale $D/U$. For a circular cylinder across the subcritical Reynolds range ($300 \lesssim \mathrm{Re}_D \lesssim 2 \times 10^5$), $\mathrm{St}$ stays remarkably constant at approximately $0.20$.
- **Core Principle & Formula:**
  $$\mathrm{St} = \frac{f D}{U} \approx 0.20$$
- **Trap to Avoid:** Confusing the shedding frequency $f$ of one full vortex pair with the frequency seen right on the wake centerline, which can show a strong $2f$ harmonic.

### Q3. Nyquist Frequency & Aliasing
- **Question:** What is the Nyquist criterion, and what happens if a signal contains energy above $f_s/2$?
- **30-Second Spoken Answer:**
  > The Nyquist–Shannon theorem states that the sampling rate $f_s$ must strictly exceed twice the highest frequency component $f_{\max}$ in the signal. Any frequency content above the Nyquist frequency $f_N = f_s/2$ folds back into the baseband spectrum as **aliasing**, creating fake low-frequency peaks that cannot be removed digitally afterward.
- **Core Principle & Formula:**
  $$f_s > 2 f_{\max}, \qquad f_N = \frac{f_s}{2}$$
- **Trap to Avoid:** Thinking you can fix aliasing by applying a digital low-pass filter after sampling — anti-aliasing filtering must happen in hardware *before* the ADC.

---

## Tier 2 — How Did We Achieve This?

### Q4. Computing a Low-Variance Wake Spectrum (Welch PSD)
- **Question:** How did we reduce spectral noise when identifying the vortex-shedding peak from a turbulent wake time series?
- **30-Second Spoken Answer:**
  > Instead of taking one raw FFT over the entire record, we used Welch's method: we split the time series into $K$ overlapping segments, multiplied each segment by a Hann window to suppress spectral leakage, computed each segment's periodogram, and averaged them. Averaging $K$ segments cuts the PSD variance by roughly a factor of $K$.
- **Core Principle & Formula:**
  $$\Delta f = \frac{f_s}{N_{\text{seg}}}, \qquad \mathrm{Var}(\hat{S}_{\text{Welch}}) \approx \frac{1}{K}\mathrm{Var}(\hat{S}_{\text{raw}})$$
- **Trap to Avoid:** Using too many tiny segments, which smears the shedding peak across wide frequency bins and degrades $\Delta f$.

### Q5. Positioning the Wake Sensor
- **Question:** How should a hot-wire or unsteady pressure probe be positioned behind a cylinder to measure the fundamental shedding frequency $f$ cleanly?
- **30-Second Spoken Answer:**
  > We place the sensor roughly $2\text{–}5$ diameters downstream and slightly off the wake centerline ($y \approx 0.5\text{–}1.0\,D$) near the edge of one shear layer. Right on the geometric centerline ($y = 0$), vortices from both the top and bottom sides pass alternately, which boosts the $2f$ second harmonic and can mask the fundamental peak $f$.
- **Core Principle & Formula:**
  $$x/D \approx 2\text{–}5, \qquad y/D \approx 0.5\text{–}1.0$$
- **Trap to Avoid:** Placing the probe directly in the near-wake recirculation bubble ($x/D < 1$), where reversing flow corrupts hot-wire rectification.

### Q6. Distinguishing Form Drag from Skin-Friction Drag
- **Question:** How do we tell from a wake velocity-deficit traverse whether a body is dominated by form drag or skin-friction drag?
- **30-Second Spoken Answer:**
  > By integrating the momentum deficit across the wake profile downstream of the body. A bluff cylinder produces a wide, deep wake with large momentum loss driven by early separation (form drag), whereas a streamlined airfoil at low angle of attack leaves a thin, shallow wake driven primarily by wall skin friction.
- **Core Principle & Formula:**
  $$D' = \rho \int_{-\infty}^{\infty} u(y)\bigl(U - u(y)\bigr)\,\mathrm{d}y$$
- **Trap to Avoid:** Measuring the wake traverse right at the trailing edge where static pressure has not yet recovered to $p_\infty$ — the simple momentum-deficit formula assumes $p(y) \approx p_\infty$.

---

## Tier 3 — Why Did We Write This?

### Q7. Why Turbulent Boundary Layers Delay Separation
- **Question:** Why does tripping a cylinder's boundary layer to turbulence dramatically reduce its drag coefficient?
- **30-Second Spoken Answer:**
  > Turbulent eddies vigorously mix high-momentum fluid from the outer flow down toward the wall, creating a much fuller near-wall velocity profile than a laminar layer. That extra momentum lets the boundary layer fight the adverse pressure gradient further around the cylinder, moving separation downstream, shrinking the low-pressure wake, and cutting form drag far more than skin friction rises.
- **Core Principle & Formula:**
  $$C_D \approx 1.2\;\text{(laminar sep.)} \;\longrightarrow\; C_D \approx 0.3\;\text{(turbulent sep., drag crisis)}$$
- **Trap to Avoid:** Saying turbulence reduces skin friction — turbulent skin friction is actually *higher*, but on a bluff body the huge reduction in pressure drag dominates.

### Q8. Why Windowing Matters in Spectral Estimation
- **Question:** Why do we multiply each Welch segment by a smooth taper such as a Hann window instead of using a rectangular cut?
- **30-Second Spoken Answer:**
  > A finite time record cut sharply at its endpoints creates an artificial step discontinuity when treated as periodic by the FFT. That discontinuity spreads energy from strong peaks into neighboring frequency bins — called **spectral leakage** — which can bury weaker harmonics. A Hann window smoothly tapers the segment ends to zero, suppressing sidelobes dramatically.
- **Core Principle & Formula:**
  $$w[n] = \frac{1}{2}\left(1 - \cos\frac{2\pi n}{N-1}\right)$$
- **Trap to Avoid:** Forgetting to normalize the PSD by the window's equivalent noise bandwidth / power sum, which biases integrated energy levels.

### Q9. Why Streamlining Cuts Drag by an Order of Magnitude
- **Question:** Why does an airfoil have roughly $10\times$ less drag than a circular cylinder of the exact same frontal thickness?
- **30-Second Spoken Answer:**
  > Even though the airfoil has a much larger wetted surface area — and therefore more skin friction — its gradual aft taper keeps the adverse pressure gradient gentle enough to prevent boundary-layer separation. Eliminating the wide low-pressure separated wake removes almost all pressure (form) drag, yielding an order-of-magnitude net drag reduction.
- **Core Principle & Formula:**
  $$C_{D,\text{total}} = C_{D,\text{friction}} + C_{D,\text{pressure}}, \qquad C_{D,\text{pressure}}^{\text{airfoil}} \ll C_{D,\text{pressure}}^{\text{cylinder}}$$
- **Trap to Avoid:** Assuming a smaller surface area always means lower drag — at moderate-to-high Reynolds numbers, preventing separation matters far more than minimizing wetted area.
