// ===== GENERACIÓN DE VHDL DEL PROCESADOR MONOCICLO RV32I (32 bits) =====
// Solo genera texto VHDL-2008: el procesador (generarVHDLProcesador) y su banco de pruebas (generarVHDLTestbench).

function generarVHDLProcesador(words, profundidad = 64) {
  const n = Math.max(profundidad, words.length + 1);
  const filas = words
    .map((v, i) => `        ${i} => x"${(v >>> 0).toString(16).padStart(8, '0').toUpperCase()}"`)
    .join(',\n');
  return `-- Procesador monociclo RV32I de 32 bits (camino de datos completo), generado por el compilador.
-- Entidades: alu, banco_registros, mem_datos, gen_inmediato, unidad_control, mem_instrucciones, procesador.
-- Nombres de senales como en las diapositivas: a1, a2, ad, di, do1, do2, wer, wem, alu_src, alu2reg, imm_rd, branch, br_neg.
-- Compilar con VHDL-2008:  ghdl -a --std=08 procesador.vhd tb_procesador.vhd && ghdl -r --std=08 tb_procesador
-- El programa termina con el salto a si mismo (beq x0, x0, fin): el PC deja de cambiar.
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

package rv32_pkg is
    -- Codigos de la ALU (tabla de las diapositivas)
    constant ALU_SUMA  : std_logic_vector(3 downto 0) := "0000";
    constant ALU_RESTA : std_logic_vector(3 downto 0) := "0001";
    constant ALU_SLL   : std_logic_vector(3 downto 0) := "0010";
    constant ALU_SLT   : std_logic_vector(3 downto 0) := "0100";
    constant ALU_SLTU  : std_logic_vector(3 downto 0) := "0110";
    constant ALU_SEQ   : std_logic_vector(3 downto 0) := "0111";
    constant ALU_XOR   : std_logic_vector(3 downto 0) := "1000";
    constant ALU_SRL   : std_logic_vector(3 downto 0) := "1010";
    constant ALU_SRA   : std_logic_vector(3 downto 0) := "1011";
    constant ALU_OR    : std_logic_vector(3 downto 0) := "1100";
    constant ALU_AND   : std_logic_vector(3 downto 0) := "1110";
    type reg_array_t is array (0 to 31) of std_logic_vector(31 downto 0);
    type ram_array_t is array (0 to 511) of std_logic_vector(31 downto 0);
end package;

----------------------------------------------------------------------
-- ALU
----------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use work.rv32_pkg.all;

entity alu is
    port (
        alu_op : in  std_logic_vector(3 downto 0);
        a, b   : in  std_logic_vector(31 downto 0);
        res    : out std_logic_vector(31 downto 0)
    );
end entity;

architecture rtl of alu is
begin
    process (alu_op, a, b)
        variable sa, sb : signed(31 downto 0);
        variable ua, ub : unsigned(31 downto 0);
        variable sh     : natural range 0 to 31;
        variable r      : std_logic_vector(31 downto 0);
    begin
        sa := signed(a);   sb := signed(b);
        ua := unsigned(a); ub := unsigned(b);
        sh := to_integer(unsigned(b(4 downto 0)));
        r  := (others => '0');
        case alu_op is
            when ALU_SUMA  => r := std_logic_vector(sa + sb);
            when ALU_RESTA => r := std_logic_vector(sa - sb);
            when ALU_SLL   => r := std_logic_vector(shift_left(ua, sh));
            when ALU_SLT   => if sa < sb then r(0) := '1'; end if;
            when ALU_SLTU  => if ua < ub then r(0) := '1'; end if;
            when ALU_SEQ   => if sa = sb then r(0) := '1'; end if;
            when ALU_XOR   => r := a xor b;
            when ALU_SRL   => r := std_logic_vector(shift_right(ua, sh));
            when ALU_SRA   => r := std_logic_vector(shift_right(sa, sh));
            when ALU_OR    => r := a or b;
            when ALU_AND   => r := a and b;
            when others    => null;
        end case;
        res <= r;
    end process;
end architecture;

----------------------------------------------------------------------
-- Banco de registros: 2 lecturas asincronas (do1, do2) y 1 escritura sincrona (di en ad si we = 1); x0 = 0
----------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use work.rv32_pkg.all;

entity banco_registros is
    port (
        clk      : in  std_logic;
        we       : in  std_logic;
        a1, a2   : in  std_logic_vector(4 downto 0);
        ad       : in  std_logic_vector(4 downto 0);
        di       : in  std_logic_vector(31 downto 0);
        do1, do2 : out std_logic_vector(31 downto 0)
    );
end entity;

architecture rtl of banco_registros is
    signal regs : reg_array_t := (others => (others => '0'));
begin
    process (clk)
    begin
        if rising_edge(clk) then
            if we = '1' and ad /= "00000" then
                regs(to_integer(unsigned(ad))) <= di;
            end if;
        end if;
    end process;

    do1 <= (others => '0') when a1 = "00000" else regs(to_integer(unsigned(a1)));
    do2 <= (others => '0') when a2 = "00000" else regs(to_integer(unsigned(a2)));
end architecture;

----------------------------------------------------------------------
-- Memoria de datos: 512 palabras, direccionada por byte (little-endian).
-- f3 = funct3: 000 lb/sb, 001 lh/sh, 010 lw/sw, 100 lbu, 101 lhu
----------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use work.rv32_pkg.all;

entity mem_datos is
    port (
        clk : in  std_logic;
        we  : in  std_logic;
        f3  : in  std_logic_vector(2 downto 0);
        ad  : in  std_logic_vector(31 downto 0);
        di  : in  std_logic_vector(31 downto 0);
        dout : out std_logic_vector(31 downto 0)
    );
end entity;

architecture rtl of mem_datos is
    signal ram : ram_array_t := (others => (others => '0'));
    signal en_rango : boolean;
begin
    en_rango <= unsigned(ad(31 downto 11)) = 0;

    -- lectura combinacional con extension de signo o de ceros
    process (ad, f3, ram, en_rango)
        variable w : std_logic_vector(31 downto 0);
        variable b : std_logic_vector(7 downto 0);
        variable h : std_logic_vector(15 downto 0);
    begin
        if en_rango then
            w := ram(to_integer(unsigned(ad(10 downto 2))));
        else
            w := (others => '0');
        end if;
        case ad(1 downto 0) is
            when "00"   => b := w(7 downto 0);
            when "01"   => b := w(15 downto 8);
            when "10"   => b := w(23 downto 16);
            when others => b := w(31 downto 24);
        end case;
        if ad(1) = '1' then h := w(31 downto 16); else h := w(15 downto 0); end if;
        case f3 is
            when "000"  => dout <= std_logic_vector(resize(signed(b), 32));
            when "001"  => dout <= std_logic_vector(resize(signed(h), 32));
            when "100"  => dout <= std_logic_vector(resize(unsigned(b), 32));
            when "101"  => dout <= std_logic_vector(resize(unsigned(h), 32));
            when others => dout <= w;
        end case;
    end process;

    -- escritura sincrona (sb, sh, sw)
    process (clk)
        variable i : integer range 0 to 511;
        variable w : std_logic_vector(31 downto 0);
    begin
        if rising_edge(clk) then
            if we = '1' and en_rango then
                i := to_integer(unsigned(ad(10 downto 2)));
                w := ram(i);
                case f3(1 downto 0) is
                    when "00" =>
                        case ad(1 downto 0) is
                            when "00"   => w(7 downto 0)   := di(7 downto 0);
                            when "01"   => w(15 downto 8)  := di(7 downto 0);
                            when "10"   => w(23 downto 16) := di(7 downto 0);
                            when others => w(31 downto 24) := di(7 downto 0);
                        end case;
                    when "01" =>
                        if ad(1) = '1' then w(31 downto 16) := di(15 downto 0);
                        else                w(15 downto 0)  := di(15 downto 0);
                        end if;
                    when others => w := di;
                end case;
                ram(i) <= w;
            end if;
        end if;
    end process;
end architecture;

----------------------------------------------------------------------
-- Generador de inmediatos
--   imm_rd = 1: tipo S (los 5 bits bajos vienen del campo rd)   branch: tipo B   jal: tipo J   upper: tipo U
----------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity gen_inmediato is
    port (
        instr                   : in  std_logic_vector(31 downto 0);
        imm_rd, branch, jal, upper : in  std_logic;
        imm                     : out std_logic_vector(31 downto 0)
    );
end entity;

architecture rtl of gen_inmediato is
begin
    process (instr, imm_rd, branch, jal, upper)
    begin
        if upper = '1' then
            imm <= instr(31 downto 12) & x"000";
        elsif jal = '1' then
            imm <= std_logic_vector(resize(signed(instr(31) & instr(19 downto 12) & instr(20) & instr(30 downto 21) & '0'), 32));
        elsif branch = '1' then
            imm <= std_logic_vector(resize(signed(instr(31) & instr(7) & instr(30 downto 25) & instr(11 downto 8) & '0'), 32));
        elsif imm_rd = '1' then
            imm <= std_logic_vector(resize(signed(instr(31 downto 25) & instr(11 downto 7)), 32));
        else
            imm <= std_logic_vector(resize(signed(instr(31 downto 20)), 32));
        end if;
    end process;
end architecture;

----------------------------------------------------------------------
-- Unidad de control (decodificador de instrucciones RV32I)
----------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use work.rv32_pkg.all;

entity unidad_control is
    port (
        opcode  : in  std_logic_vector(6 downto 0);
        funct3  : in  std_logic_vector(2 downto 0);
        funct7  : in  std_logic;                       -- bit 30 de la instruccion
        wer     : out std_logic;                       -- escribe en el banco de registros
        wem     : out std_logic;                       -- escribe en la memoria de datos
        alu_src : out std_logic;                       -- 0: do2, 1: inmediato
        alu2reg : out std_logic;                       -- 0: resultado de la ALU, 1: dato de memoria
        imm_rd  : out std_logic;                       -- inmediato tipo S
        branch  : out std_logic;                       -- salto condicional
        br_neg  : out std_logic;                       -- invierte la condicion (bne, bge, bgeu)
        jal     : out std_logic;
        jalr    : out std_logic;
        upper   : out std_logic;                       -- lui / auipc (inmediato tipo U)
        a_sel   : out std_logic_vector(1 downto 0);    -- entrada A de la ALU: 00 do1, 01 cero (lui), 10 pc (auipc)
        alu_op  : out std_logic_vector(3 downto 0)
    );
end entity;

architecture rtl of unidad_control is
begin
    process (opcode, funct3, funct7)
    begin
        wer <= '0'; wem <= '0'; alu_src <= '0'; alu2reg <= '0'; imm_rd <= '0';
        branch <= '0'; br_neg <= '0'; jal <= '0'; jalr <= '0'; upper <= '0';
        a_sel <= "00"; alu_op <= ALU_SUMA;

        case opcode is
            when "0110011" =>                                   -- tipo R
                wer <= '1';
                case funct3 is
                    when "000" => if funct7 = '1' then alu_op <= ALU_RESTA; else alu_op <= ALU_SUMA; end if;
                    when "001" => alu_op <= ALU_SLL;
                    when "010" => alu_op <= ALU_SLT;
                    when "011" => alu_op <= ALU_SLTU;
                    when "100" => alu_op <= ALU_XOR;
                    when "101" => if funct7 = '1' then alu_op <= ALU_SRA; else alu_op <= ALU_SRL; end if;
                    when "110" => alu_op <= ALU_OR;
                    when others => alu_op <= ALU_AND;
                end case;
            when "0010011" =>                                   -- tipo I aritmetico
                wer <= '1'; alu_src <= '1';
                case funct3 is
                    when "000" => alu_op <= ALU_SUMA;
                    when "001" => alu_op <= ALU_SLL;
                    when "010" => alu_op <= ALU_SLT;
                    when "011" => alu_op <= ALU_SLTU;
                    when "100" => alu_op <= ALU_XOR;
                    when "101" => if funct7 = '1' then alu_op <= ALU_SRA; else alu_op <= ALU_SRL; end if;
                    when "110" => alu_op <= ALU_OR;
                    when others => alu_op <= ALU_AND;
                end case;
            when "0000011" =>                                   -- lb lh lw lbu lhu
                wer <= '1'; alu_src <= '1'; alu2reg <= '1';
            when "0100011" =>                                   -- sb sh sw
                wem <= '1'; alu_src <= '1'; imm_rd <= '1';
            when "1100011" =>                                   -- beq bne blt bge bltu bgeu
                branch <= '1';
                case funct3 is
                    when "000"  => alu_op <= ALU_SEQ;
                    when "001"  => alu_op <= ALU_SEQ;  br_neg <= '1';
                    when "100"  => alu_op <= ALU_SLT;
                    when "101"  => alu_op <= ALU_SLT;  br_neg <= '1';
                    when "110"  => alu_op <= ALU_SLTU;
                    when others => alu_op <= ALU_SLTU; br_neg <= '1';
                end case;
            when "0110111" =>                                   -- lui
                wer <= '1'; alu_src <= '1'; upper <= '1'; a_sel <= "01";
            when "0010111" =>                                   -- auipc
                wer <= '1'; alu_src <= '1'; upper <= '1'; a_sel <= "10";
            when "1101111" =>                                   -- jal
                wer <= '1'; jal <= '1';
            when "1100111" =>                                   -- jalr
                wer <= '1'; alu_src <= '1'; jalr <= '1';
            when others => null;
        end case;
    end process;
end architecture;

----------------------------------------------------------------------
-- Memoria de programa (ROM)
----------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity mem_instrucciones is
    port (
        pc    : in  std_logic_vector(31 downto 0);
        instr : out std_logic_vector(31 downto 0)
    );
end entity;

architecture rtl of mem_instrucciones is
    constant N : natural := ${n};
    type rom_t is array (0 to N - 1) of std_logic_vector(31 downto 0);
    constant ROM : rom_t := (
${filas},
        others => x"00000013"
    );
begin
    instr <= ROM(to_integer(unsigned(pc(31 downto 2)))) when unsigned(pc(31 downto 2)) < N
             else x"00000013";
end architecture;

----------------------------------------------------------------------
-- Procesador monociclo RV32I (camino de datos completo)
----------------------------------------------------------------------
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use work.rv32_pkg.all;

entity procesador is
    port (
        clk    : in  std_logic;
        rst    : in  std_logic;
        pc_out : out std_logic_vector(31 downto 0)
    );
end entity;

architecture rtl of procesador is
    signal pc, pc4, pc_target, pc_next : std_logic_vector(31 downto 0) := (others => '0');
    signal instr, imm                  : std_logic_vector(31 downto 0);
    signal a1, a2, ad                  : std_logic_vector(4 downto 0);
    signal di, do1, do2                : std_logic_vector(31 downto 0);
    signal alu_a, alu_b, alu_res       : std_logic_vector(31 downto 0);
    signal mem_do                      : std_logic_vector(31 downto 0);
    signal wer, wem, alu_src, alu2reg  : std_logic;
    signal imm_rd, branch, br_neg      : std_logic;
    signal jal, jalr, upper            : std_logic;
    signal a_sel                       : std_logic_vector(1 downto 0);
    signal alu_op                      : std_logic_vector(3 downto 0);
    signal tomar_salto                 : std_logic;
begin
    -- Registro PC
    process (clk)
    begin
        if rising_edge(clk) then
            if rst = '1' then
                pc <= (others => '0');
            else
                pc <= pc_next;
            end if;
        end if;
    end process;
    pc_out <= pc;

    -- Busqueda de la instruccion
    u_im : entity work.mem_instrucciones port map (pc => pc, instr => instr);

    -- Campos de la instruccion
    a1 <= instr(19 downto 15);
    a2 <= instr(24 downto 20);
    ad <= instr(11 downto 7);

    u_cu : entity work.unidad_control
        port map (opcode => instr(6 downto 0), funct3 => instr(14 downto 12), funct7 => instr(30),
                  wer => wer, wem => wem, alu_src => alu_src, alu2reg => alu2reg, imm_rd => imm_rd,
                  branch => branch, br_neg => br_neg, jal => jal, jalr => jalr, upper => upper,
                  a_sel => a_sel, alu_op => alu_op);

    u_imm : entity work.gen_inmediato
        port map (instr => instr, imm_rd => imm_rd, branch => branch, jal => jal, upper => upper, imm => imm);

    u_rf : entity work.banco_registros
        port map (clk => clk, we => wer, a1 => a1, a2 => a2, ad => ad, di => di, do1 => do1, do2 => do2);

    -- Entradas de la ALU
    alu_a <= do1 when a_sel = "00" else
             (others => '0') when a_sel = "01" else
             pc;
    alu_b <= imm when alu_src = '1' else do2;

    u_alu : entity work.alu port map (alu_op => alu_op, a => alu_a, b => alu_b, res => alu_res);

    -- Memoria de datos
    u_dm : entity work.mem_datos
        port map (clk => clk, we => wem, f3 => instr(14 downto 12), ad => alu_res, di => do2, dout => mem_do);

    -- Dato a escribir en el banco de registros (alu2reg; jal y jalr guardan pc + 4)
    di <= pc4     when (jal = '1' or jalr = '1') else
          mem_do  when alu2reg = '1' else
          alu_res;

    -- Siguiente PC
    pc4        <= std_logic_vector(unsigned(pc) + 4);
    pc_target  <= std_logic_vector(unsigned(pc) + unsigned(imm));
    tomar_salto <= branch and (alu_res(0) xor br_neg);
    pc_next <= alu_res(31 downto 1) & '0' when jalr = '1' else
               pc_target                  when (jal = '1' or tomar_salto = '1') else
               pc4;
end architecture;
`;
}

// Banco de pruebas: ejecuta hasta que el PC deja de cambiar y vuelca registros y memoria (VHDL-2008, nombres externos)
function generarVHDLTestbench(maxCiclos = 400000) {
  return `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use std.textio.all;
use work.rv32_pkg.all;

entity tb_procesador is
end entity;

architecture sim of tb_procesador is
    signal clk : std_logic := '0';
    signal rst : std_logic := '1';
    signal pc  : std_logic_vector(31 downto 0);
    constant MAX_CICLOS : natural := ${maxCiclos};
begin
    uut : entity work.procesador port map (clk => clk, rst => rst, pc_out => pc);

    process
        alias regs is << signal .tb_procesador.uut.u_rf.regs : reg_array_t >>;
        alias ram  is << signal .tb_procesador.uut.u_dm.ram  : ram_array_t >>;
        variable ultimo  : std_logic_vector(31 downto 0) := (others => '1');
        variable iguales : natural := 0;
        variable ciclos  : natural := 0;
        variable l       : line;
    begin
        for i in 1 to 2 loop
            clk <= '0'; wait for 5 ns; clk <= '1'; wait for 5 ns;
        end loop;
        rst <= '0';
        while iguales < 4 and ciclos < MAX_CICLOS loop
            clk <= '0'; wait for 5 ns; clk <= '1'; wait for 5 ns;
            ciclos := ciclos + 1;
            if pc = ultimo then iguales := iguales + 1; else iguales := 0; end if;
            ultimo := pc;
        end loop;
        if iguales < 4 then
            write(l, string'("TIMEOUT")); writeline(output, l);
        else
            write(l, string'("PC ") & to_hstring(pc)); writeline(output, l);
            for i in 0 to 31 loop
                write(l, string'("R ") & integer'image(i) & " " & to_hstring(regs(i))); writeline(output, l);
            end loop;
            for i in 0 to 511 loop
                if ram(i) /= x"00000000" then
                    write(l, string'("M ") & integer'image(i) & " " & to_hstring(ram(i))); writeline(output, l);
                end if;
            end loop;
            write(l, string'("FIN ") & integer'image(ciclos)); writeline(output, l);
        end if;
        wait;
    end process;
end architecture;
`;
}
