// SPDX-License-Identifier: Apache-2.0

package term

import (
	"github.com/egoist/mygo/plugins/terminal"
	"github.com/egoist/mygo/ui"
)

// BlockOptions configure a native terminal block connected to a wavesrv PTY.
type BlockOptions struct {
	Conn *Conn
	// Font overrides the terminal font; zero uses MyGo's default.
	Font terminal.Font
	// Scrollback is the scrollback size; zero uses MyGo's default.
	Scrollback int
	// NoExitMessage suppresses the plugin's exit line when the host shows it.
	NoExitMessage bool
	// FollowsTheme lets the terminal use the light/dark window theme.
	FollowsTheme bool
	// ShellIntegration is for local shell OSC 133 only; with Conn it must be false.
	ShellIntegration bool
	// OnTitle reports the program's title (OSC 0/2).
	OnTitle func(title string)
	// OnExit reports the connected PTY ending or disconnecting.
	OnExit func(code int)
	// OnResize reports the final grid size the terminal view is using.
	OnResize func(cols, rows int)
}

// Block owns a MyGo native terminal attached to one wavesrv block.
type Block struct {
	term *terminal.Terminal
	conn *Conn
}

// NewBlock creates a terminal view wrapper around a Conn.
func NewBlock(opts BlockOptions) (*Block, error) {
	if opts.Conn == nil {
		return nil, errNilConn
	}
	topts := terminal.Options{
		Conn:             opts.Conn,
		Font:             opts.Font,
		Scrollback:       opts.Scrollback,
		NoExitMessage:    opts.NoExitMessage,
		ShellIntegration: false,
		ResizeByConn:     false,
		OnTitle:          opts.OnTitle,
		OnExit:           opts.OnExit,
		OnResize:         opts.OnResize,
	}
	t, err := terminal.New(topts)
	if err != nil {
		return nil, err
	}
	return &Block{term: t, conn: opts.Conn}, nil
}

// View returns the native terminal element. It must be placed inside a
// MyGo view (Column/Row/Box) and sized by its caller.
func (b *Block) View() ui.Element {
	return terminal.View(b.term)
}

// Terminal exposes the underlying plugin terminal.
func (b *Block) Terminal() *terminal.Terminal { return b.term }

// Conn exposes the wavesrv connection.
func (b *Block) Conn() *Conn { return b.conn }

// Close releases the terminal and connection.
func (b *Block) Close() error {
	var err error
	if b.term != nil {
		if terr := b.term.Close(); terr != nil {
			err = terr
		}
	}
	if b.conn != nil {
		if cerr := b.conn.Close(); cerr != nil && err == nil {
			err = cerr
		}
	}
	return err
}

var errNilConn = errString("term: nil Conn")

type errString string

func (e errString) Error() string { return string(e) }
