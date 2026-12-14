# Fluid Mechanics Fundamentals Primer

**Module:** 00 · Ground-Zero Primer  
**Prerequisites:** Basic algebra and Newtonian mechanics  
**Estimated Reading Time:** 12 minutes

---

## 1. What Makes Air Flow?

Air is a continuous fluid made of colliding molecules. At room temperature and sea-level conditions, standard dry air has a density of roughly $\rho \approx 1.20\,\text{kg/m}^3$ and exerts an isotropic static pressure of roughly $p_{\text{atm}} \approx 101{,}325\,\text{Pa}$.

Fluid accelerates whenever there is a **pressure gradient** ($\nabla p \neq 0$). Air flows naturally from regions of higher static pressure toward regions of lower static pressure, much like a ball rolling downhill. In a wind tunnel, a fan creates a controlled pressure difference across the circuit so air accelerates smoothly through a contraction nozzle into the test section.

## 2. Ambient, Absolute, and Gauge Pressure

Engineers use three pressure reference conventions, and mixing them up is one of the most common lab errors:

| Pressure Scale | Reference Zero | Typical Wind-Tunnel Value | Primary Instrument |
| --- | --- | --- | --- |
| **Absolute** ($p_{\text{abs}}$) | Perfect vacuum ($0\,\text{Pa}$) | $\approx 101{,}300\,\text{Pa}$ | Barometer, absolute transducer |
| **Ambient** ($p_{\text{atm}}$) | Local room atmosphere | $98\text{–}103\,\text{kPa}$ | Lab weather station |
| **Gauge** ($p_{\text{gauge}}$) | Local ambient ($p_{\text{abs}} - p_{\text{atm}}$) | $-500\text{ to }+2{,}000\,\text{Pa}$ | Differential manometer / transducer |

$$p_{\text{abs}} = p_{\text{atm}} + p_{\text{gauge}}$$

:::explain Why do wind tunnels measure gauge or differential pressure instead of absolute pressure?
At $U = 15\,\text{m/s}$, the dynamic pressure of air is only $q = \tfrac{1}{2}\rho U^2 \approx 135\,\text{Pa}$ — barely $0.13\%$ of atmospheric pressure! Subtracting two separate $101{,}325\,\text{Pa}$ absolute sensors would bury a $135\,\text{Pa}$ signal in sensor noise. A **differential** pressure transducer mechanically subtracts the two pressures across a single diaphragm before digitization, preserving high resolution.
:::

## 3. Static, Dynamic, and Total Pressure

:::source L1 Slides · Slide 2 (Probe Physics) | L1_Slides.html#slide-2 | Shared pressure-reference schematic

Along a steady, inviscid, incompressible streamline, Bernoulli's equation expresses conservation of mechanical energy per unit volume:

$$p_t = p + \frac{1}{2}\rho U^2 = p + q$$

- **Static pressure ($p$):** The thermodynamic pressure felt by a sensor moving with the fluid — or by a smooth, flush wall tap drilled perpendicular ($90^\circ$) to the streamlines.
- **Dynamic pressure ($q = \tfrac{1}{2}\rho U^2$):** The kinetic energy per unit volume of the bulk flow.
- **Total (stagnation) pressure ($p_t$):** The pressure recovered when the flow is brought smoothly to rest ($u = 0$) at the nose of a Pitot probe.

:::figure figures/diag_pressures.svg | Static wall tap vs. Pitot stagnation nose and the pressure reference ladder connecting vacuum, ambient, gauge, static, and total pressure.

## 4. Speed of Sound and the Mach Number

:::source missing | Original textbook or lecture PDF page numbers not supplied in this demo pack

Pressure disturbances propagate through an ideal gas at the **speed of sound**:

$$a = \sqrt{\gamma R T}$$

For dry air ($\gamma = 1.4$, $R = 287\,\text{J/(kg}\cdot\text{K)}$) at $T = 293.15\,\text{K}$ ($20^\circ\text{C}$), $a \approx 343\,\text{m/s}$.

The **Mach number** compares the flow speed $U$ to the speed of sound:

$$\mathrm{Ma} = \frac{U}{a}$$

When $\mathrm{Ma} < 0.3$ (roughly $U < 100\,\text{m/s}$ in room-temperature air), density changes caused by aerodynamic compression remain below $5\%$, so the **incompressible Bernoulli equation** $U = \sqrt{2q/\rho}$ is accurate for routine lab calculations. Above $\mathrm{Ma} > 0.3$, compressibility effects become significant and isentropic gas-dynamics relations must be used instead.

:::widget pressure-mach

## 5. Quick Readiness Check

Before moving to Lecture 1, confirm you can explain in one sentence:

1. Why a flush wall static tap must be burr-free and perpendicular to the flow.
2. Why $q = p_t - p$ scales with $U^2$ rather than $U$.
3. Why $\mathrm{Ma} = 0.3$ marks the practical boundary between incompressible and compressible aerodynamics.
