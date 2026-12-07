require "nvchad.options"

-- add yours here!

-- local o = vim.o
-- o.cursorlineopt ='both' -- to enable cursorline!
--
vim.opt.mouse = ""

-- Clipboard inside herdr: herdr forwards OSC 52 writes to the local client's clipboard, but does
-- not answer nvim's OSC 52 capability query, so nvim reports "clipboard: No provider". Use OSC 52
-- for copy; paste "+/"* from nvim's own unnamed register (OSC 52 reads need a herdr grant and can
-- stall; terminal paste still works). Under tmux nvim's built-in tmux provider is used instead.
if (vim.env.TERM_PROGRAM == "herdr" or vim.env.HERDR_ENV) and not vim.env.TMUX then
  local osc52 = require "vim.ui.clipboard.osc52"
  local function paste()
    return { vim.fn.split(vim.fn.getreg '"', "\n"), vim.fn.getregtype '"' }
  end
  vim.g.clipboard = {
    name = "OSC 52 (herdr)",
    copy = { ["+"] = osc52.copy "+", ["*"] = osc52.copy "*" },
    paste = { ["+"] = paste, ["*"] = paste },
  }
end

vim.opt.spell = true

vim.g.fortran_free_source = 1
vim.g.fortran_have_tabs = 1
vim.g.fortran_more_precise = 1
vim.g.fortran_do_enddo = 1
vim.g.fortran_CUDA = 1

vim.filetype.add {
  extension = {
    pf = "fortran",
  },
}

vim.api.nvim_create_autocmd({ "BufWritePre" }, {
  pattern = { "*.py", "*.cpp", "*.txt", "" },
  command = [[%s/\s\+$//e]],
})

vim.opt.diffopt =
  'filler,vertical,internal,algorithm:patience,indent-heuristic,context:3'

vim.opt.fillchars = {
  fold = ' ',
  diff = '╱',
  wbr = '─',
  msgsep = '─',
  horiz = ' ',
  horizup = '│',
  horizdown = '│',
  vertright = '│',
  vertleft = '│',
  verthoriz = '│',
}

vim.opt.list = true
vim.opt.listchars:append { trail = "·", tab = "▸ " }
--
