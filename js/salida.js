// ===== FORMATOS DE SALIDA =====
const aHex = w => w.map(v => v.toString(16).padStart(8, '0')).join('\n');
const aBin = w => w.map(v => v.toString(2).padStart(32, '0')).join('\n');

function aVHDL(w, profundidad = 256, arq = 'RISC-V') {
  const NOP = arq === 'MIPS' ? '00000000' : '00000013';   // nop RISC-V: addi x0,x0,0 · nop MIPS: sll $0,$0,0
  const n = Math.max(profundidad, w.length);
  const filas = w.map((v, i) => `        ${i} => x"${v.toString(16).padStart(8, '0').toUpperCase()}"`).join(',\n');
  return `-- Memoria de instrucciones generada por el compilador (${arq === 'MIPS' ? 'MIPS32' : 'RISC-V RV32I'})
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity imem is
    port (
        addr  : in  std_logic_vector(7 downto 0);   -- índice de palabra (PC / 4)
        instr : out std_logic_vector(31 downto 0)
    );
end entity;

architecture rtl of imem is
    type rom_t is array (0 to ${n - 1}) of std_logic_vector(31 downto 0);
    constant PROGRAMA : rom_t := (
${filas},
        others => x"${NOP}"   -- nop
    );
begin
    instr <= PROGRAMA(to_integer(unsigned(addr)));
end architecture;
`;
}
