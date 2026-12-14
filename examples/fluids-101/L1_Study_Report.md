# L1 — Pressure & Pitot Measurement Fundamentals

**Module:** Lecture 1 · Wind-Tunnel Metrology  
**Topics:** Static Calibration, Zero-Offset Drift, Signal-to-Noise Scaling, Pitot-Static Alignment  
**Core Formula:** $U = \sqrt{2(p_t - p)/\rho}$

---

## 1. Measurement Architecture

:::source L1 Slides · Slides 1–2 | L1_Slides.html#slide-1 | Pitot-static architecture & probe physics

In a low-speed wind tunnel ($\mathrm{Ma} < 0.3$), freestream velocity $U$ is rarely measured directly. Instead, a **Pitot-static probe** senses total pressure $p_t$ at its stagnation nose and static pressure $p$ through a ring of side ports (or a flush wall static tap). Connecting both lines to a single differential pressure transducer yields the dynamic pressure:

$$q = p_t - p = \frac{1}{2}\rho U^2 \quad \Longrightarrow \quad U = \sqrt{\frac{2q}{\rho}}$$

Air density $\rho$ is computed from ambient barometric pressure $p_{\text{atm}}$ and test-section temperature $T$ via the ideal-gas law:

$$\rho = \frac{p_{\text{atm}}}{R T}, \qquad R = 287.05\,\text{J/(kg}\cdot\text{K)}$$

:::figure figures/diag_pressures.svg | Pitot-static probe geometry, flush wall static tap, and pressure reference scales used in wind-tunnel velocity calibration.

## 2. Static Transducer Calibration

:::source L1 Slides · Slide 3 | L1_Slides.html#slide-3 | Linear calibration & hysteresis check

A piezoelectric or piezoresistive differential pressure transducer outputs a voltage $V$ that is approximately linear with applied pressure $\Delta p$:

$$\Delta p = S \cdot (V - V_0) = S \cdot V + b$$

where $S$ is the calibration sensitivity ($\text{Pa/V}$) and $V_0$ is the zero-flow offset voltage. During static calibration against a reference manometer or precision pressure calibrator, we step across both ascending and descending pressure points to quantify:

| Metric | Definition | Physical Meaning |
| --- | --- | --- |
| **Sensitivity $S$** | Slope $\mathrm{d}(\Delta p)/\mathrm{d}V$ | Gain converting voltage to Pascals |
| **Non-linearity** | $\max |\Delta p_{\text{fit}} - \Delta p_{\text{ref}}|$ | Maximum deviation from a straight line |
| **Hysteresis** | $\max |V_{\text{up}} - V_{\text{down}}|$ at equal $\Delta p$ | Mechanical memory of the sensor diaphragm |
| **Zero-offset drift** | $\Delta V_0 = V_{0,\text{after}} - V_{0,\text{before}}$ | Thermal or electronic baseline shift |

## 3. Zero-Offset Drift and Tare Strategy

:::source L1 Slides · Slide 4 | L1_Slides.html#slide-4 | Baseline drift & tare rule

Even a high-grade laboratory transducer drifts slightly as room temperature or bridge excitation warms up. Because the dynamic pressure scales with $U^2$, a tiny zero-offset error $\delta q_0$ causes a disproportionately large velocity error at low tunnel speeds!

:::explain Numerical example: why zero-offset drift destroys low-speed accuracy
Suppose a transducer drifts by just $\delta q_0 = +2.0\,\text{Pa}$.
- At $U = 30\,\text{m/s}$ ($q \approx 540\,\text{Pa}$), a $2\,\text{Pa}$ drift shifts $q$ by $0.37\%$, shifting $U$ by only $0.19\%$.
- At $U = 3\,\text{m/s}$ ($q \approx 5.4\,\text{Pa}$), the exact same $2\,\text{Pa}$ drift shifts $q$ by $37\%$, inflating the calculated velocity by nearly $17\%$!

Recording a **zero-flow tare** immediately before and after each tunnel run removes systematic baseline drift.
:::

## 4. Uncertainty Propagation & SNR Scaling

:::source L1 Slides · Slide 5 | L1_Slides.html#slide-5 | Error propagation & $1/U^2$ collapse

Applying first-order Gaussian error propagation to $U = \sqrt{2q/\rho}$ (assuming independent uncertainties in $q$ and $\rho$):

$$\frac{u(U)}{U} = \sqrt{\left(\frac{u(q)}{2q}\right)^2 + \left(\frac{u(\rho)}{2\rho}\right)^2}$$

When transducer noise dominates over barometric/temperature uncertainty, this simplifies to the key **signal-to-noise (SNR) scaling law**:

$$\frac{u(U)}{U} \approx \frac{u(q)}{2q} = \frac{u(q)}{\rho U^2}$$

Notice two crucial consequences:
1. The factor of $1/2$ comes from the square-root exponent ($U \propto q^{1/2}$): a $2\%$ uncertainty in dynamic pressure produces only a $1\%$ uncertainty in velocity.
2. Because $q \propto U^2$, the relative velocity uncertainty grows inversely with $U^2$ as speed drops — making Pitot tubes poorly suited for very low speeds ($U < 2\,\text{m/s}$) unless paired with a dedicated low-range micromanometer.

:::widget pressure-mach

## 5. Practical Probe Alignment Rules

:::source L1 Slides · Slide 6 | L1_Slides.html#slide-6 | Wall-tap burr bias checkpoint
:::source missing | Source slide or PDF page numbers for yaw/pitch ($\pm 10^\circ$) and tubing-length rules not supplied

- **Yaw/pitch alignment:** Standard hemispherical-nose Pitot-static probes stay within $1\%$ accuracy for yaw angles up to roughly $\pm 10^\circ$; beyond that, static ports experience asymmetric flow acceleration and under-read $p$.
- **Wall static taps:** Keep the orifice diameter small ($0.5\text{–}1.0\,\text{mm}$), sharp-edged, and completely free of burrs. A protruding burr creates local separation and biases $p$ downward.
- **Tubing length:** Keep pressure tubes short and leak-checked; long narrow tubes act as a Helmholtz resonator that damps unsteady fluctuations.

## 6. Oral Defense Prep (What / How / Why)

- **What is the Pitot-static probe actually measuring?** It measures the differential pressure $q = p_t - p$ between the stagnation nose ($u = 0$) and the side static ports, from which velocity is inferred via Bernoulli's equation.
- **How did we suppress systematic baseline error?** By taking zero-flow tare voltages before and after each run and performing an ascending/descending static calibration against a reference pressure standard.
- **Why does relative velocity uncertainty blow up at low tunnel speeds?** Because $u(U)/U \approx u(q)/(2q) \propto 1/U^2$; fixed transducer noise $u(q)$ becomes a large fraction of the tiny dynamic pressure $q$ at low $U$.
