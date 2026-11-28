use anchor_lang::prelude::*;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, Transfer};

declare_id!("HUF8LNnmUhGffSVi5n32ge5wXQmPGPSSSTb9UHRwc44p");

#[program]
pub mod sapi_escrow {
    use super::*;

    /// Locks USDC from the client's token account into a program-controlled PDA vault
    /// tied to a specific invoice ID and freelancer destination wallet.
    pub fn create_and_fund_escrow(
        ctx: Context<CreateAndFundEscrow>,
        invoice_id: u64,
        amount: u64,
    ) -> Result<()> {
        require!(amount > 0, EscrowError::InvalidAmount);

        let escrow = &mut ctx.accounts.escrow;
        escrow.client = ctx.accounts.client.key();
        escrow.freelancer = ctx.accounts.freelancer.key();
        escrow.mint = ctx.accounts.mint.key();
        escrow.invoice_id = invoice_id;
        escrow.amount = amount;
        escrow.status = EscrowStatus::Funded;
        escrow.bump = ctx.bumps.escrow;

        let cpi_accounts = Transfer {
            from: ctx.accounts.client_ata.to_account_info(),
            to: ctx.accounts.vault.to_account_info(),
            authority: ctx.accounts.client.to_account_info(),
        };
        let cpi_ctx = CpiContext::new(ctx.accounts.token_program.to_account_info(), cpi_accounts);
        token::transfer(cpi_ctx, amount)?;

        Ok(())
    }

    /// Releases locked USDC from the PDA vault to the freelancer's token account
    /// once the client approves the deliverable, and closes the vault account.
    pub fn release_funds(ctx: Context<ReleaseFunds>) -> Result<()> {
        let escrow = &mut ctx.accounts.escrow;
        require!(
            escrow.status == EscrowStatus::Funded,
            EscrowError::InvalidStatus
        );

        let client_key = escrow.client;
        let invoice_bytes = escrow.invoice_id.to_le_bytes();
        let signer_seeds: &[&[&[u8]]] = &[&[
            b"escrow",
            client_key.as_ref(),
            &invoice_bytes,
            &[escrow.bump],
        ]];

        let transfer_accounts = Transfer {
            from: ctx.accounts.vault.to_account_info(),
            to: ctx.accounts.freelancer_ata.to_account_info(),
            authority: escrow.to_account_info(),
        };
        let transfer_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            transfer_accounts,
            signer_seeds,
        );
        token::transfer(transfer_ctx, escrow.amount)?;

        let close_accounts = CloseAccount {
            account: ctx.accounts.vault.to_account_info(),
            destination: ctx.accounts.client.to_account_info(),
            authority: escrow.to_account_info(),
        };
        let close_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            close_accounts,
            signer_seeds,
        );
        token::close_account(close_ctx)?;

        escrow.status = EscrowStatus::Released;
        Ok(())
    }

    /// Cancels an unfunded/unreleased milestone escrow and refunds all locked USDC
    /// back to the funding client, closing the PDA vault.
    pub fn cancel_escrow(ctx: Context<CancelEscrow>) -> Result<()> {
        let escrow = &mut ctx.accounts.escrow;
        require!(
            escrow.status == EscrowStatus::Funded,
            EscrowError::InvalidStatus
        );

        let client_key = escrow.client;
        let invoice_bytes = escrow.invoice_id.to_le_bytes();
        let signer_seeds: &[&[&[u8]]] = &[&[
            b"escrow",
            client_key.as_ref(),
            &invoice_bytes,
            &[escrow.bump],
        ]];

        let transfer_accounts = Transfer {
            from: ctx.accounts.vault.to_account_info(),
            to: ctx.accounts.client_ata.to_account_info(),
            authority: escrow.to_account_info(),
        };
        let transfer_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            transfer_accounts,
            signer_seeds,
        );
        token::transfer(transfer_ctx, escrow.amount)?;

        let close_accounts = CloseAccount {
            account: ctx.accounts.vault.to_account_info(),
            destination: ctx.accounts.client.to_account_info(),
            authority: escrow.to_account_info(),
        };
        let close_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            close_accounts,
            signer_seeds,
        );
        token::close_account(close_ctx)?;

        escrow.status = EscrowStatus::Cancelled;
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(invoice_id: u64)]
pub struct CreateAndFundEscrow<'info> {
    #[account(mut)]
    pub client: Signer<'info>,

    /// CHECK: Recipient freelancer wallet stored in EscrowAccount.
    pub freelancer: UncheckedAccount<'info>,

    pub mint: Account<'info, Mint>,

    #[account(
        mut,
        constraint = client_ata.mint == mint.key() @ EscrowError::InvalidTokenAccount,
        constraint = client_ata.owner == client.key() @ EscrowError::Unauthorized
    )]
    pub client_ata: Account<'info, TokenAccount>,

    #[account(
        init,
        payer = client,
        space = 8 + EscrowAccount::INIT_SPACE,
        seeds = [b"escrow", client.key().as_ref(), &invoice_id.to_le_bytes()],
        bump
    )]
    pub escrow: Account<'info, EscrowAccount>,

    #[account(
        init,
        payer = client,
        seeds = [b"vault", escrow.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = escrow
    )]
    pub vault: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct ReleaseFunds<'info> {
    #[account(mut)]
    pub client: Signer<'info>,

    #[account(
        mut,
        seeds = [b"escrow", client.key().as_ref(), &escrow.invoice_id.to_le_bytes()],
        bump = escrow.bump,
        has_one = client @ EscrowError::Unauthorized,
        has_one = mint @ EscrowError::InvalidTokenAccount
    )]
    pub escrow: Account<'info, EscrowAccount>,

    pub mint: Account<'info, Mint>,

    #[account(
        mut,
        seeds = [b"vault", escrow.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = escrow
    )]
    pub vault: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = freelancer_ata.mint == mint.key() @ EscrowError::InvalidTokenAccount,
        constraint = freelancer_ata.owner == escrow.freelancer @ EscrowError::InvalidTokenAccount
    )]
    pub freelancer_ata: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct CancelEscrow<'info> {
    #[account(mut)]
    pub client: Signer<'info>,

    #[account(
        mut,
        seeds = [b"escrow", client.key().as_ref(), &escrow.invoice_id.to_le_bytes()],
        bump = escrow.bump,
        has_one = client @ EscrowError::Unauthorized,
        has_one = mint @ EscrowError::InvalidTokenAccount
    )]
    pub escrow: Account<'info, EscrowAccount>,

    pub mint: Account<'info, Mint>,

    #[account(
        mut,
        seeds = [b"vault", escrow.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = escrow
    )]
    pub vault: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = client_ata.mint == mint.key() @ EscrowError::InvalidTokenAccount,
        constraint = client_ata.owner == client.key() @ EscrowError::Unauthorized
    )]
    pub client_ata: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[account]
#[derive(InitSpace)]
pub struct EscrowAccount {
    pub client: Pubkey,
    pub freelancer: Pubkey,
    pub mint: Pubkey,
    pub invoice_id: u64,
    pub amount: u64,
    pub status: EscrowStatus,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum EscrowStatus {
    Funded,
    Released,
    Cancelled,
}

#[error_code]
pub enum EscrowError {
    #[msg("Escrow amount must be greater than zero.")]
    InvalidAmount,
    #[msg("Escrow is not currently in a funded state.")]
    InvalidStatus,
    #[msg("Only the funding client can perform this action.")]
    Unauthorized,
    #[msg("Token account does not match expected mint or owner.")]
    InvalidTokenAccount,
}
