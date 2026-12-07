:::kicker Lecture 1 · Wind-Tunnel Metrology
# Pressure & Pitot Measurement Fundamentals

:::fund Core Takeaway
A Pitot-static probe measures **dynamic pressure** $q = p_t - p$ directly across a single differential diaphragm, turning mechanical energy conservation into a rugged velocity sensor.
:::

:::math
U = \sqrt{\frac{2(p_t - p)}{\rho}} = \sqrt{\frac{2q}{\rho}}
:::

- **Scope:** Low-speed incompressible wind tunnels ($\mathrm{Ma} < 0.3$).
- **Navigation:** Use `←` / `→` to step slides, `G` for grid overview, `Ctrl+K` to search.

---

:::kicker Slide 2 · Probe Physics
# Static Wall Tap vs. Pitot Stagnation Nose

:::figure figures/diag_pressures.svg | Static wall tap ($90^\circ$ to flow), Pitot stagnation nose ($u = 0$), and the pressure reference ladder.

:::explain Why must the static ports sit several diameters behind the nose?
Flow accelerates around the probe nose, locally lowering static pressure. Placing the side static ring roughly $6\text{–}8$ probe diameters downstream lets the nose acceleration recover while staying upstream of the support-stem blockage field.
:::

---

:::kicker Slide 3 · Calibration Model
# Linear Calibration & Hysteresis Check

:::grid-2
**Static Calibration Equation**

$$\Delta p = S \cdot (V - V_0)$$

- Step up **and** down against a reference calibrator.
- Sensitivity $S$ ($\text{Pa/V}$) is the least-squares slope.
- Difference between up/down sweeps reveals **hysteresis**.
::col::
:::trap Exam Trap: Ascending-Only Calibration
Never calibrate only in one direction! A diaphragm with mechanical hysteresis looks perfectly linear on an ascending sweep while hiding a systematic offset when tunnel speed decreases.
:::
:::

---

:::kicker Slide 4 · Baseline Drift
# Zero-Offset Drift Destroys Low-Speed Accuracy

:::fund Tare Rule
Always record a **zero-flow voltage $V_0$** with the fan off before and after every tunnel sweep.
:::

- At $U = 30\,\text{m/s}$ ($q \approx 540\,\text{Pa}$), a $2\,\text{Pa}$ drift shifts $U$ by only **$0.19\%$**.
- At $U = 3\,\text{m/s}$ ($q \approx 5.4\,\text{Pa}$), the exact same $2\,\text{Pa}$ drift shifts $U$ by **$+17\%$**!

:::quiz Quick Check: If a transducer drifts by $+1.5\,\text{Pa}$ at $q = 15\,\text{Pa}$, what is the approximate relative velocity error? | Since $q$ is biased by $+10\%$, the square-root relation $U \propto \sqrt{q}$ produces roughly a $+5\%$ velocity error ($\sqrt{1.10} - 1 \approx +4.9\%$).

---

:::kicker Slide 5 · Error Propagation
# Signal-to-Noise Scaling: $u(U)/U \propto 1/U^2$

:::math
\frac{u(U)}{U} = \sqrt{\left(\frac{u(q)}{2q}\right)^2 + \left(\frac{u(\rho)}{2\rho}\right)^2} \approx \frac{u(q)}{2q} = \frac{u(q)}{\rho U^2}
:::

:::grid-2
**Good News (Factor of 1/2)**
- Because $U \propto q^{1/2}$, a $2\%$ pressure error causes only a $1\%$ velocity error.
- Density errors ($p_{\text{atm}}, T$) are also halved.
::col::
**Bad News ($1/U^2$ Collapse)**
- Halving the wind-tunnel speed quarters $q$ and **quadruples** the relative velocity uncertainty.
- Below $U \approx 2\,\text{m/s}$, switch to a micromanometer or hot-wire.
:::

---

:::kicker Slide 6 · Oral Defense Drill
# 30-Second Exam Checkpoints

:::quiz What happens to measured velocity $U$ if a flush wall static tap has a protruding burr? | The burr causes local flow separation and lowers measured $p$, which inflates $q = p_t - p$ and biases the calculated velocity $U$ high.

:::quiz Why do we use a single differential transducer instead of two absolute sensors? | Subtracting two $101\,\text{kPa}$ absolute sensors adds their full-scale noise together, burying a $50\text{–}500\,\text{Pa}$ dynamic pressure signal.

:::fund Next Step
Open **L1 Exam Q&A** from the top bar to drill all 9 What / How / Why questions in Shuffle mode!
:::
