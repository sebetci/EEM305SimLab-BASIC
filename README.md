# EEM305SimLab-BASIC — 8051 Core Simulator

Prepared by **Sercan Sebetçi** as a simulation tool for the **EEM305 Microprocessors** course taught by Prof. Dr. Şuayb Çağrı Yener at Sakarya University.

A small teaching tool that shows, one button at a time, how an 8051 assembly program becomes machine code and how the processor runs it: **Compile → Load to Flash → Reset → Fetch → Decode → Execute**. Under every button you see the file and function that does the work. The interface is in Turkish.

## Quick Start

- **Open in your browser:** [https://sebetci.github.io/EEM305SimLab-BASIC/core/](https://sebetci.github.io/EEM305SimLab-BASIC/core/)
- **Offline:** copy the folder and double-click `core/index.html`. No installation, build step or internet connection is required.

## Features

- **Two-pass assembler** with a listing that explains how every byte was encoded (opcode table, `Rn` in the opcode, relative offsets)
- **Fetch / decode / execute** as separate steps, with a log of every register, RAM and flag change
- **Two cores:** ADuC841 (single-cycle 8052 core used in the course: 1 machine cycle = 1 clock, up to 20 MHz) and the classic Intel 8051 (1 machine cycle = 12 clocks). Instruction cycle counts come from the ADuC841/842/843 data sheet (Table 5) and the Intel MCS-51 manual
- **Oscillator and timing:** choose the core and the crystal frequency; the panel shows the clock period, the duration of one cycle, the last instruction and the total run time, and draws a timing diagram of the input signal (XTAL1 clock) and the output signal (ALE) for the last instruction
- **Machine cycles:** every instruction in the listing shows its cycle count for the selected core; the elapsed simulated time is accumulated instruction by instruction
- **Manual and automatic run:** in automatic mode the program runs on its own in slowed-down real time; the time scale (×1 … ×10 000 000) sets how long one simulated microsecond takes on screen (×1 000 000: 1 µs → 1 s). Slow instructions are shown stage by stage. Breakpoints are set by clicking an address in the listing. The real time elapsed since Run (pauses excluded) is shown next to the simulated time, and the listing scrolls to follow the running instruction
- **Live signal view:** in automatic mode the oscillator card shows a live logic-analyzer style graph of the XTAL1 clock (input), ALE (output) and every port pin the program uses; for a pin toggling periodically (software PWM, square wave) the frequency, period and duty cycle are measured
- **Timer/Counter 0 and 1:** modes 0–3, GATE, timer (every cycle) or counter (falling edges on T0 = P3.4 / T1 = P3.5); TMOD and TCON bit by bit, time left to overflow
- **Interrupts:** INT0, Timer 0, INT1, Timer 1 with IE/IP, two priority levels, nesting and RETI; interrupts can be triggered by hand (a 1→0→1 pulse on P3.2/P3.3, or setting TF0/TF1)
- **Ports at bit level:** for all four ports, the latch, the external input, the pin level and the direction of each bit are shown; changed bits are highlighted and the log lists every bit change (`P1.2: 0→1`)
- **Port input:** every pin the program does not only write to has a switch in the "Dış giriş" row — click it to drive the pin 0 or 1. Reading instructions (`MOV A,P1`, `JB P1.0`) read the pins (latch AND external input); read-modify-write instructions (`ANL P1,#…`, `SETB P1.0`, `INC P1`) read the latch. On the ADuC841, Port 1 is input only
- **Bit instructions:** `SETB` / `CLR` / `CPL bit`, `MOV C,bit`, `MOV bit,C`, `JB`, `JNB`, `JBC` with operands such as `P1.0`, `ACC.7`, `20h.3`, `TR0`, `EA`
- Flash, internal RAM (00h–7Fh), register and SFR views; step back with "Geri"; "Başa Dön" returns everything to the start (stops the run, clears the compilation, flash, pin inputs, breakpoints and elapsed time; the source code is kept)

## Files

```text
index.html             Redirect to core/
core/index.html        The simulator page
core/style.css         Styles
core/js/cpu.js         Processor state: flash, RAM, SFRs, port latch and pins, bit access
core/js/clock.js       Cores (ADuC841 / 8051) and crystal: how long an instruction takes
core/js/opcodes.js     Opcode table: opcode, length, cycles per core, effect
core/js/assembler.js   Two-pass assembler
core/js/timers.js      Timer/Counter 0 and 1, sampling of INT0/INT1 and T0/T1 pins
core/js/interrupts.js  Interrupt selection and response
core/js/emulator.js    Load, reset, fetch, decode, execute; cycle counter and simulated time
core/js/ports.js       Which port pins the program reads and writes (input / output)
core/js/panels.js      Oscillator, timer and interrupt panels
core/js/autorun.js     Automatic run, time scale and elapsed real time
core/js/scope.js       Live signal graph in automatic mode (XTAL1, ALE, port pins)
core/js/ui.js          Buttons and tables (no calculations)
test.asm               Example program (array operations)
docs/                  Documentation
```

## Contact

sercan.sebetci@ogr.sakarya.edu.tr
