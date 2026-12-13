// disk-scan writes one portable NDJSON snapshot and/or publishes it.
package main

import (
	"context"
	"os"
	"os/signal"
	"syscall"

	"github.com/go-go-golems/glazed/pkg/cli"
	"github.com/go-go-golems/glazed/pkg/cmds"
	"github.com/go-go-golems/glazed/pkg/cmds/fields"
	"github.com/go-go-golems/glazed/pkg/cmds/schema"
	"github.com/go-go-golems/glazed/pkg/cmds/values"
	"github.com/go-go-golems/glazed/pkg/middlewares"
	"github.com/go-go-golems/glazed/pkg/types"
	"github.com/pkg/errors"
	"github.com/rs/zerolog"
	"github.com/wesen/ncdu-agent/disk-scan/pkg/inventory"
)

type command struct{ *cmds.CommandDescription }

var _ cmds.GlazeCommand = (*command)(nil)

type settings struct {
	Root      string   `glazed:"root"`
	Archive   string   `glazed:"archive"`
	Source    string   `glazed:"source"`
	Exclude   []string `glazed:"exclude"`
	Replay    string   `glazed:"replay"`
	Publish   string   `glazed:"publish"`
	TokenFile string   `glazed:"token-file"`
	LogLevel  string   `glazed:"log-level"`
}

func description() *command {
	return &command{cmds.NewCommandDescription("disk-scan",
		cmds.WithShort("Index directory metadata and publish a portable snapshot"),
		cmds.WithArguments(fields.New("root", fields.TypeString, fields.WithIsArgument(true), fields.WithHelp("Absolute directory to measure"))),
		cmds.WithFlags(
			fields.New("archive", fields.TypeString, fields.WithHelp("New private NDJSON file outside root")),
			fields.New("source", fields.TypeString, fields.WithHelp("Label matching the publishing credential")),
			fields.New("exclude", fields.TypeStringList, fields.WithHelp("Exact paths relative to the scan root")),
			fields.New("replay", fields.TypeString, fields.WithHelp("Publish an existing NDJSON archive")),
			fields.New("publish", fields.TypeString, fields.WithHelp("API base URL ending in /api")),
			fields.New("token-file", fields.TypeString, fields.WithHelp("Private file holding a publishing token")),
			fields.New("log-level", fields.TypeString, fields.WithDefault("warn"), fields.WithHelp("Zerolog verbosity")),
		))}
}
func (c *command) RunIntoGlazeProcessor(ctx context.Context, v *values.Values, out middlewares.Processor) error {
	var opt settings
	if err := v.DecodeSectionInto(schema.DefaultSlug, &opt); err != nil {
		return err
	}
	level, err := zerolog.ParseLevel(opt.LogLevel)
	if err != nil {
		return err
	}
	log := zerolog.New(os.Stderr).Level(level)
	if (opt.Publish == "") != (opt.TokenFile == "") {
		return errors.New("provide both --publish and --token-file")
	}
	var s inventory.Summary
	if opt.Replay != "" {
		if opt.Root != "" || opt.Source != "" || opt.Archive != "" || len(opt.Exclude) > 0 || opt.Publish == "" {
			return errors.New("use --replay only with publishing options")
		}
		opt.Archive = opt.Replay
	} else {
		if opt.Root == "" || opt.Source == "" || opt.Archive == "" {
			return errors.New("provide root, --archive and --source")
		}
		s, err = inventory.Create(ctx, opt.Root, opt.Source, opt.Archive, opt.Exclude)
		if err != nil {
			return errors.Wrap(err, "collect inventory")
		}
		log.Info().Int("files", s.Files).Msg("archive ready")
	}
	if opt.Publish != "" {
		s, err = inventory.Replay(ctx, opt.Archive, opt.Publish, opt.TokenFile)
		if err != nil {
			return errors.Wrap(err, "publish failed, retry this archive with --replay")
		}
	}
	return out.AddRow(ctx, types.NewRow(types.MRP("source", s.Source), types.MRP("id", s.ID), types.MRP("files", s.Files), types.MRP("dirs", s.Dirs), types.MRP("errors", s.Errors), types.MRP("batches", s.Batches), types.MRP("gen", s.Generation)))
}
func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	cmd, err := cli.BuildCobraCommandFromCommand(description())
	if err == nil {
		cmd.SilenceErrors = true
		cmd.SilenceUsage = true
		err = cmd.ExecuteContext(ctx)
	}
	if err != nil {
		log := zerolog.New(os.Stderr)
		log.Error().Err(err).Msg("disk-scan")
		os.Exit(1)
	}
}
