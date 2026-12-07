# L1 — Oral Exam Questions: Pressure & Pitot Measurement

**Module:** Lecture 1 · Wind-Tunnel Metrology  
**Format:** 3-Tier Oral Defense Drill (What / How / Why)

---

## Tier 1 — What Is This?

### Q1. Static vs. Total vs. Dynamic Pressure
- **Question:** What is the physical difference between static pressure $p$, dynamic pressure $q$, and total pressure $p_t$?
- **30-Second Spoken Answer:**
  > Static pressure $p$ is the isotropic thermodynamic pressure felt by a fluid parcel moving with the flow. Dynamic pressure $q = \tfrac{1}{2}\rho U^2$ is the kinetic energy per unit volume of the bulk motion. Total pressure $p_t = p + q$ is the pressure recovered when the flow is decelerated smoothly and isentropically to zero velocity at a stagnation point.
- **Core Principle & Formula:**
  $$p_t = p + q = p + \frac{1}{2}\rho U^2$$
- **Trap to Avoid:** Calling dynamic pressure a "force pushing sideways on a wall" — a flush wall tap feels only static pressure $p$, never $q$.

### Q2. Gauge vs. Absolute Pressure
- **Question:** What distinguishes absolute pressure from gauge pressure, and which one does a differential Pitot transducer measure?
- **30-Second Spoken Answer:**
  > Absolute pressure is referenced to a perfect vacuum ($0\,\text{Pa}$), whereas gauge pressure is referenced to local ambient atmospheric pressure. A differential Pitot transducer measures neither directly — it measures the difference $p_t - p$ across its diaphragm, which automatically cancels ambient atmospheric pressure.
- **Core Principle & Formula:**
  $$p_{\text{abs}} = p_{\text{atm}} + p_{\text{gauge}}, \qquad \Delta p_{\text{Pitot}} = p_t - p = q$$
- **Trap to Avoid:** Using gauge pressure instead of absolute pressure $p_{\text{atm}}$ when calculating air density $\rho = p_{\text{atm}}/(RT)$.

### Q3. Incompressible Compressibility Limit
- **Question:** What is the Mach number threshold for treating airflow as incompressible in a wind-tunnel lab?
- **30-Second Spoken Answer:**
  > The standard engineering threshold is $\mathrm{Ma} = U/a < 0.3$, which corresponds to roughly $100\,\text{m/s}$ in room-temperature air. Below $\mathrm{Ma} = 0.3$, aerodynamic density variations stay below $5\%$, so the incompressible Bernoulli equation remains accurate without isentropic compressibility corrections.
- **Core Principle & Formula:**
  $$\mathrm{Ma} = \frac{U}{\sqrt{\gamma R T}} < 0.3$$
- **Trap to Avoid:** Assuming air is always incompressible just because it is a gas at low altitude — speed relative to $a \approx 343\,\text{m/s}$ is what controls compressibility.

---

## Tier 2 — How Did We Achieve This?

### Q4. Static Calibration Procedure
- **Question:** How do we calibrate a differential pressure transducer and check for hysteresis?
- **30-Second Spoken Answer:**
  > We connect the transducer in parallel with a precision reference pressure calibrator and record output voltage across stepped pressures in both ascending and descending order. A linear least-squares fit gives the sensitivity $S$ and intercept, while the difference between ascending and descending readings at identical pressures quantifies diaphragm hysteresis.
- **Core Principle & Formula:**
  $$\Delta p = S \cdot (V - V_0)$$
- **Trap to Avoid:** Calibrating only in the ascending direction, which completely hides mechanical hysteresis and zero-return lag.

### Q5. Eliminating Zero-Offset Drift
- **Question:** How did we handle thermal and electronic zero-offset drift during wind-tunnel runs?
- **30-Second Spoken Answer:**
  > We recorded a zero-flow tare voltage with the tunnel fan completely off immediately before and after each measurement sweep. Subtracting the interpolated zero-flow voltage $V_0$ from every run reading removes systematic baseline drift before converting voltage to Pascals.
- **Core Principle & Formula:**
  $$q_{\text{corr}} = S \cdot (V_{\text{run}} - V_{0,\text{tare}})$$
- **Trap to Avoid:** Relying on a factory zero offset measured weeks earlier, which introduces a large bias at low speeds where $q$ is small.

### Q6. Computing Air Density Accurately
- **Question:** How do we obtain the air density $\rho$ needed to invert $q$ into freestream speed $U$?
- **30-Second Spoken Answer:**
  > We measure the lab's absolute barometric pressure $p_{\text{atm}}$ and test-section temperature $T$ in Kelvin, then apply the ideal-gas law $\rho = p_{\text{atm}}/(RT)$ with $R = 287.05\,\text{J/(kg}\cdot\text{K)}$. Using actual lab conditions rather than a textbook $1.225\,\text{kg/m}^3$ prevents a $2\text{–}4\%$ systematic bias on warm or low-pressure days.
- **Core Principle & Formula:**
  $$\rho = \frac{p_{\text{atm}}}{R T}, \qquad U = \sqrt{\frac{2q}{\rho}}$$
- **Trap to Avoid:** Plugging temperature in Celsius instead of Kelvin into the ideal-gas equation.

---

## Tier 3 — Why Did We Write This?

### Q7. Why Relative Velocity Error Explodes at Low Speed
- **Question:** Why does the relative uncertainty $u(U)/U$ grow rapidly when the wind-tunnel speed is reduced?
- **30-Second Spoken Answer:**
  > From error propagation on $U = \sqrt{2q/\rho}$, the relative velocity uncertainty scales as $u(U)/U \approx u(q)/(2q) = u(q)/(\rho U^2)$. Because transducer noise $u(q)$ is roughly fixed while dynamic pressure drops quadratically with $U^2$, the signal-to-noise ratio collapses at low velocities.
- **Core Principle & Formula:**
  $$\frac{u(U)}{U} \approx \frac{u(q)}{2q} = \frac{u(q)}{\rho U^2}$$
- **Trap to Avoid:** Claiming velocity uncertainty is constant across the full tunnel range simply because the pressure sensor has a constant $\pm 1\,\text{Pa}$ datasheet accuracy.

### Q8. Why Differential Sensors Beat Two Absolute Sensors
- **Question:** Why do we wire a Pitot-static probe to one differential transducer instead of subtracting two separate absolute pressure sensors?
- **30-Second Spoken Answer:**
  > Atmospheric pressure is around $101{,}300\,\text{Pa}$, whereas a $10\,\text{m/s}$ airflow has a dynamic pressure of only $60\,\text{Pa}$. Subtracting two independent $100\,\text{kPa}$ sensors adds their full-scale noise and calibration errors together, completely burying the $60\,\text{Pa}$ signal; a differential sensor cancels $p_{\text{atm}}$ mechanically across one diaphragm.
- **Core Principle & Formula:**
  $$u(p_t - p)_{\text{2 sensors}} = \sqrt{u(p_t)^2 + u(p)^2} \gg u(q)_{\text{diff}}$$
- **Trap to Avoid:** Thinking digital subtraction in software has the same precision as mechanical differential sensing across a low-range diaphragm.

### Q9. Why Static Tap Burrs Corrupt Velocity Readings
- **Question:** Why must a flush wall static tap be sharp-edged, small, and completely burr-free?
- **30-Second Spoken Answer:**
  > Any protruding burr or rounded lip disturbs the streamlines grazing the wall, causing local acceleration or tiny flow separation across the orifice. That lowers the measured static pressure $p$, which artificially inflates $q = p_t - p$ and causes us to overestimate the true wind-tunnel speed $U$.
- **Core Principle & Formula:**
  $$p_{\text{meas}} < p_{\text{true}} \implies q_{\text{meas}} > q_{\text{true}} \implies U_{\text{meas}} > U_{\text{true}}$$
- **Trap to Avoid:** Assuming a slightly rough tap only adds random noise — it actually creates a repeatable, directional bias.
